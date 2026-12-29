<?php

declare(strict_types=1);

require_once __DIR__ . '/verify-release.php';

const REPOSITORY = 'hitosh308/lateed-games';
const RELEASE_PREFIX = 'lateed-static-';
const ZIP_NAME = 'lateed-static.zip';
const PUBLIC_ORIGIN = 'https://lateed-games.com';
const API = 'https://api.github.com/repos/' . REPOSITORY;
const RELEASE_DOWNLOAD = 'https://github.com/' . REPOSITORY . '/releases/download/';
const MAX_ZIP = 128 * 1024 * 1024;
const MAX_EXPANDED = 256 * 1024 * 1024;
const MAX_METADATA = 64 * 1024;
const MAX_MANIFEST = 2 * 1024 * 1024;
const MAX_FILES = 4096;

function pullLog(string $message): void
{
    fwrite(STDOUT, gmdate('Y-m-d\TH:i:s\Z') . ' ' . $message . PHP_EOL);
}

function fetchHttps(string $url, $stream, int $limit, array $headers, int $timeout): array
{
    $used = 0;
    $curl = curl_init($url);
    curl_setopt_array($curl, [
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_ENCODING => '',
        CURLOPT_USERAGENT => 'lateed-games-release-pull/1',
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_WRITEFUNCTION => static function ($handle, string $chunk) use ($stream, $limit, &$used): int {
            $used += strlen($chunk);
            return $used <= $limit ? (int) fwrite($stream, $chunk) : 0;
        },
    ]);
    if (curl_exec($curl) === false) {
        throw new RuntimeException('HTTPS transfer failed or exceeded its size limit (cURL ' . curl_errno($curl) . ').');
    }
    return [curl_getinfo($curl, CURLINFO_RESPONSE_CODE), curl_getinfo($curl, CURLINFO_REDIRECT_URL)];
}

function readGithub(string $url, $stream, int $limit): int
{
    // Redirects are expected only for ZIP downloads, to GitHub's release asset CDN.
    $download = str_starts_with($url, RELEASE_DOWNLOAD);
    $headers = ['Accept: application/vnd.github+json', 'X-GitHub-Api-Version: 2022-11-28'];
    for ($redirects = 0; $redirects <= 2; $redirects++) {
        [$status, $url] = fetchHttps($url, $stream, $limit, $headers, 60);
        if ($status < 300 || $status >= 400) {
            return $status;
        }

        if (!$download || !preg_match('~\Ahttps://release-assets\.githubusercontent\.com/~', $url)) {
            throw new RuntimeException('Unexpected GitHub redirect.');
        }
        if (!ftruncate($stream, 0) || !rewind($stream)) {
            throw new RuntimeException('Cannot reset the download stream.');
        }
    }
    throw new RuntimeException('Too many GitHub redirects.');
}

function githubJson(callable $fetch, string $url, bool $allowMissing = false): ?array
{
    $stream = fopen('php://memory', 'w+');
    try {
        $status = $fetch($url, $stream, MAX_METADATA);
        if ($allowMissing && $status === 404) {
            return null;
        }
        if ($status !== 200) {
            throw new RuntimeException('GitHub API returned HTTP ' . $status . '.');
        }
        rewind($stream);
        $result = json_decode(stream_get_contents($stream), true, flags: JSON_THROW_ON_ERROR);
        if (!is_array($result)) {
            throw new RuntimeException('Expected GitHub API metadata.');
        }
        return $result;
    } finally {
        fclose($stream);
    }
}

function approvedPublication(array $release, string $key): array
{
    $envelope = json_decode($release['body'] ?? '', true, flags: JSON_THROW_ON_ERROR);
    $message = base64_decode($envelope['payload'] ?? '', true);
    $signature = base64_decode($envelope['signature'] ?? '', true);
    if ($message === false || $signature === false
        || openssl_verify($message, $signature, $key, OPENSSL_ALGO_SHA256) !== 1) {
        throw new RuntimeException('Publication signature is invalid.');
    }
    $approval = json_decode($message, true, flags: JSON_THROW_ON_ERROR);
    $sha = $approval['sha'] ?? '';
    $sequence = $approval['sequence'] ?? null;
    $size = $approval['size'] ?? null;
    $tag = RELEASE_PREFIX . $sequence . '-' . $sha;
    $url = RELEASE_DOWNLOAD . $tag . '/' . ZIP_NAME;
    if (($approval['format'] ?? null) !== 1 || ($approval['repository'] ?? null) !== REPOSITORY
        || !is_int($sequence) || $sequence < 1 || $sequence > 9999999999
        || !preg_match('/\A[a-f0-9]{40}\z/', $sha)
        || !preg_match('/\A[a-f0-9]{64}\z/', $approval['zipSha256'] ?? '')
        || !preg_match('/\A[a-f0-9]{64}\z/', $approval['metadataSha256'] ?? '')
        || !preg_match('~\Ahttps://github\.com/hitosh308/lateed-games/actions/runs/[0-9]+\z~', $approval['ci'] ?? '')
        || !is_int($size) || $size < 1 || $size > MAX_ZIP
        || ($approval['tag'] ?? null) !== $tag || ($release['tag_name'] ?? null) !== $tag
        || ($release['draft'] ?? null) !== false || ($release['prerelease'] ?? null) !== false
        || ($release['immutable'] ?? null) !== true
        || ($release['html_url'] ?? null) !== 'https://github.com/' . REPOSITORY . '/releases/tag/' . $tag) {
        throw new RuntimeException('Publication metadata or immutable release is invalid.');
    }
    $asset = $release['assets'][0] ?? [];
    if (count($release['assets'] ?? []) !== 1 || ($asset['name'] ?? null) !== ZIP_NAME
        || ($asset['state'] ?? null) !== 'uploaded' || ($asset['size'] ?? null) !== $size
        || ($asset['digest'] ?? null) !== 'sha256:' . $approval['zipSha256']
        || ($asset['browser_download_url'] ?? null) !== $url) {
        throw new RuntimeException('GitHub asset differs from the signed publication.');
    }
    return $approval;
}

function unpackPublication(string $path, string $site): void
{
    $zip = new ZipArchive();
    if ($zip->open($path, ZipArchive::RDONLY | ZipArchive::CHECKCONS) !== true) {
        throw new RuntimeException('Invalid release ZIP.');
    }
    try {
        $seen = [];
        $total = 0;
        if ($zip->numFiles > MAX_FILES) {
            throw new RuntimeException('Too many ZIP entries.');
        }
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $entry = $zip->statIndex($i);
            $name = $entry['name'];
            $segments = explode('/', $name);
            foreach ($segments as $segment) {
                if (!staticName($segment)) {
                    throw new RuntimeException('Invalid ZIP entry path.');
                }
            }
            $allowed = match (count($segments)) {
                1 => in_array($name, ['release.json', 'SHA256SUMS'], true),
                2 => $segments[0] === 'static' && in_array($segments[1], staticLayout()['files'], true),
                default => $segments[0] === 'static' && staticAsset($segments[1], basename($name)),
            };
            $total += $entry['size'];
            $limit = match ($name) {
                'release.json' => MAX_METADATA,
                'SHA256SUMS' => MAX_MANIFEST,
                default => MAX_EXPANDED,
            };
            if (!$allowed || isset($seen[$name]) || $total > MAX_EXPANDED || $entry['size'] > $limit
                || $entry['encryption_method'] !== ZipArchive::EM_NONE
                || !in_array($entry['comp_method'], [ZipArchive::CM_STORE, ZipArchive::CM_DEFLATE], true)
                || !$zip->getExternalAttributesIndex($i, $system, $attributes)
                || $system !== ZipArchive::OPSYS_UNIX || ($attributes >> 16 & 0170000) !== 0100000) {
                throw new RuntimeException('Unexpected ZIP entry, type or size.');
            }
            $seen[$name] = $entry['size'];
        }

        // Stream only validated regular files, creating directories ourselves.
        foreach ($seen as $name => $size) {
            $destination = $site . '/' . $name;
            $directory = dirname($destination);
            if (!is_dir($directory) && !mkdir($directory, 0700, true)) {
                throw new RuntimeException('Cannot create a staging directory.');
            }
            $source = $zip->getStream($name);
            if ($source === false) {
                throw new RuntimeException('Cannot read a ZIP entry.');
            }
            try {
                $output = fopen($destination, 'xb');
                if ($output === false) {
                    throw new RuntimeException('Cannot create a staged file.');
                }
                try {
                    $written = stream_copy_to_stream($source, $output, $size + 1);
                    if (!fflush($output) || $written !== $size || !feof($source)) {
                        throw new RuntimeException('ZIP entry length mismatch or extraction failed.');
                    }
                } finally {
                    fclose($output);
                }
            } finally {
                fclose($source);
            }
        }
    } finally {
        $zip->close();
    }
}

function pullState(string $path): bool
{
    if (is_link($path) || (file_exists($path) && !is_file($path))) {
        throw new RuntimeException('Unsafe pull state.');
    }
    return is_file($path);
}

function removeStaging(string $path): void
{
    $tree = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($path, FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::CHILD_FIRST,
    );
    foreach ($tree as $entry) {
        $entry->isDir() && !$entry->isLink() ? rmdir($entry->getPathname()) : unlink($entry->getPathname());
    }
    rmdir($path);
}

function releaseRoot(string $home): string
{
    $root = $home . '/lateed-games-releases';
    if (realpath($root) !== $root || !is_dir($root) || (fileperms($root) & 0077) !== 0) {
        throw new RuntimeException('Expected a canonical, private release directory (0700).');
    }
    return $root;
}

function withDeployLock(string $root, callable $operation): void
{
    $lock = $root . '/.deploy-lock';
    if (!@mkdir($lock, 0700)) {
        throw new RuntimeException('Another deployment holds the lock or the lock is unavailable.');
    }
    try {
        clearstatcache();
        $operation();
    } finally {
        rmdir($lock);
    }
}

function deploymentHistory(string $root): array
{
    $path = $root . '/.deploy-history';
    if (!pullState($path)) {
        return [];
    }
    $lines = file($path, FILE_IGNORE_NEW_LINES);
    if ($lines === false) {
        throw new RuntimeException('Cannot read deployment history.');
    }
    $history = [];
    foreach ($lines as $line) {
        if (!preg_match('/\A\S+ \S+ ([a-f0-9]{40}) ([a-f0-9]{64})\z/', $line, $match)) {
            throw new RuntimeException('Invalid deployment history.');
        }
        $history[] = [$match[1], $match[2]];
    }
    return $history;
}

function keepStagedRelease(string $root, string $staged, string $sha, string $hash): void
{
    withDeployLock($root, static function () use ($root, $staged, $sha, $hash): void {
        foreach (deploymentHistory($root) as [$recordedSha, $recordedHash]) {
            if ($recordedSha === $sha && $recordedHash !== $hash) {
                throw new RuntimeException('Release metadata conflict for ' . $sha . ': history has a different hash.');
            }
        }
        $site = $root . '/' . $sha;
        if (file_exists($site) || is_link($site)) {
            // Earlier staged releases must remain available under their original hash.
            try {
                verifyRelease($site, $sha, $hash);
            } catch (Throwable $error) {
                throw new RuntimeException('Existing staged release ' . $sha . ' was preserved: ' . $error->getMessage());
            }
        } elseif (!rename($staged, $site)) {
            throw new RuntimeException('Cannot install the verified release in staging.');
        }
    });
}

function readPublicSite(string $url, $stream, int $limit): int
{
    // Read the fixed origin over TLS without following redirects.
    [$status] = fetchHttps($url, $stream, $limit, ['Cache-Control: no-cache'], 15);
    return $status;
}

function verifyPublicSite(string $sha, string $hash, callable $fetch): void
{
    $query = '?release-check=' . $sha . '-' . bin2hex(random_bytes(8));
    foreach (['/release.json', '/ja/', '/en/'] as $path) {
        $metadata = $path === '/release.json';
        $stream = fopen('php://temp', 'w+b');
        try {
            try {
                $status = $fetch(PUBLIC_ORIGIN . $path . $query, $stream, $metadata ? MAX_METADATA : 2 * 1024 * 1024);
            } catch (Throwable $error) {
                throw new RuntimeException($path . ': ' . $error->getMessage());
            }
            if ($status !== 200) {
                throw new RuntimeException($path . ' returned HTTP ' . $status . '.');
            }
            if ($metadata) {
                rewind($stream);
                $contents = stream_get_contents($stream);
                $json = json_decode($contents, true);
                if (($json['sha'] ?? null) !== $sha) {
                    throw new RuntimeException($path . ' does not serve the expected SHA.');
                }
                if (!hash_equals($hash, hash('sha256', $contents))) {
                    throw new RuntimeException($path . ' does not match the expected SHA-256.');
                }
            }
        } finally {
            fclose($stream);
        }
    }
}

function confirmPublicRelease(string $root, callable $fetch, ?array $expected = null): void
{
    withDeployLock($root, static function () use ($root, $fetch, $expected): void {
        if (pullState($root . '/.deploy-pending')) {
            throw new RuntimeException('Deployment interrupted. Recover it before checking public HTTPS.');
        }
        $pending = $root . '/.https-pending';
        $hasPending = pullState($pending);
        $history = deploymentHistory($root);
        $current = end($history);
        if ($current === false) {
            throw new RuntimeException('No recorded file deployment to check over HTTPS.');
        }
        if ($expected !== null && ($current !== $expected || !$hasPending)) {
            throw new RuntimeException('The expected file deployment is no longer pending its HTTPS check.');
        }
        [$sha, $hash] = $current;
        pullLog('Checking public HTTPS: ' . $sha . ' (' . $hash . ')');
        try {
            verifyPublicSite($sha, $hash, $fetch);
        } catch (Throwable $error) {
            // Do not write or roll back site files on an HTTPS failure.
            $enabled = $root . '/.pull-enabled';
            if (pullState($enabled) && !unlink($enabled)) {
                throw new RuntimeException('Public HTTPS check failed and pull could not be paused: ' . $error->getMessage());
            }
            if (!$hasPending && !touch($pending)) {
                throw new RuntimeException('Public HTTPS check failed and its marker could not be set: ' . $error->getMessage());
            }
            throw new RuntimeException('Public HTTPS check failed: ' . $error->getMessage());
        }
        if ($hasPending && !unlink($pending)) {
            throw new RuntimeException('Cannot clear the HTTPS confirmation marker.');
        }
        pullLog('Public HTTPS verified: ' . $sha . ' (' . $hash . ') /release.json, /ja/, /en/');
    });
}

function pollRelease(string $home, string $key, callable $fetch, callable $fetchPublic): void
{
    $root = releaseRoot($home);
    if (!pullState($root . '/.pull-enabled')) {
        return;
    }
    $lockPath = $root . '/.pull-lock';
    pullState($lockPath);
    $lock = fopen($lockPath, 'c');
    if ($lock === false) {
        throw new RuntimeException('Cannot open the pull lock.');
    }
    try {
        if (!flock($lock, LOCK_EX | LOCK_NB, $busy)) {
            if ($busy) {
                return;
            }
            throw new RuntimeException('Cannot lock the pull process.');
        }
        if (pullState($root . '/.deploy-pending')) {
            throw new RuntimeException('Deployment interrupted. Recover before applying a release.');
        }

        if (pullState($root . '/.https-pending')) {
            throw new RuntimeException('Public HTTPS confirmation is pending. Run pull-release.php --verify-https.');
        }

        $release = githubJson($fetch, API . '/releases/latest', allowMissing: true);
        if ($release === null || !str_starts_with($release['tag_name'] ?? '', RELEASE_PREFIX)) {
            return;
        }
        $approval = approvedPublication($release, $key);
        $attempted = $root . '/.pull-attempted';
        if (pullState($attempted)) {
            $highwater = file_get_contents($attempted);
            if (!preg_match('/\A[1-9][0-9]{0,9}\n\z/', $highwater)) {
                throw new RuntimeException('Invalid pull state.');
            }
            if ($approval['sequence'] <= (int) $highwater) {
                return;
            }
        }

        $sha = $approval['sha'];
        $tag = $approval['tag'];
        $ref = githubJson($fetch, API . '/git/ref/tags/' . $tag);
        if (($ref['ref'] ?? null) !== 'refs/tags/' . $tag || ($ref['object']['type'] ?? null) !== 'commit'
            || ($ref['object']['sha'] ?? null) !== $sha) {
            throw new RuntimeException('GitHub tag does not point to the signed commit.');
        }
        pullLog('Checking ' . $tag);
        $temporary = $root . '/.pull-' . bin2hex(random_bytes(12));
        if (!mkdir($temporary, 0700)) {
            throw new RuntimeException('Cannot create private pull staging.');
        }
        try {
            $archive = $temporary . '/' . ZIP_NAME;
            $stream = fopen($archive, 'xb');
            if ($stream === false) {
                throw new RuntimeException('Cannot create the download file.');
            }
            try {
                $status = $fetch(RELEASE_DOWNLOAD . $tag . '/' . ZIP_NAME, $stream, $approval['size']);
                if (!fflush($stream) || $status !== 200 || fstat($stream)['size'] !== $approval['size']) {
                    throw new RuntimeException('ZIP download failed or has the wrong length (HTTP ' . $status . ').');
                }
            } finally {
                fclose($stream);
            }
            if (!hash_equals($approval['zipSha256'], digest($archive))) {
                throw new RuntimeException('ZIP digest differs from the signed publication.');
            }
            $staged = $temporary . '/site';
            unpackPublication($archive, $staged);
            $hash = $approval['metadataSha256'];
            verifyRelease($staged, $sha, $hash);
            $metadata = json_decode(file_get_contents($staged . '/release.json'), true, flags: JSON_THROW_ON_ERROR);
            if ($metadata['ci'] !== $approval['ci']) {
                throw new RuntimeException('Release metadata refers to a different CI run.');
            }

            keepStagedRelease($root, $staged, $sha, $hash);

            $process = proc_open(
                ['sh', __DIR__ . '/deploy-static.sh', '--apply-pull', $sha, $hash, (string) $approval['sequence']],
                [0 => ['file', '/dev/null', 'r'], 1 => STDOUT, 2 => STDERR],
                $pipes,
            );
            if (!is_resource($process) || proc_close($process) !== 0) {
                throw new RuntimeException('Deployment stopped. Check the deploy history and recovery marker.');
            }
            confirmPublicRelease($root, $fetchPublic, [$sha, $hash]);
            pullLog('Finished ' . $tag);
        } finally {
            removeStaging($temporary);
        }
    } finally {
        fclose($lock);
    }
}

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    umask(0077);
    try {
        $recheck = $argc === 2 && $argv[1] === '--verify-https';
        if (($argc !== 1 && !$recheck) || !extension_loaded('curl')
            || (!$recheck && (!extension_loaded('openssl') || !extension_loaded('zip')))) {
            throw new RuntimeException('Usage: php pull-release.php [--verify-https], with curl and (for pull) OpenSSL and Zip.');
        }
        $home = realpath((string) getenv('HOME'));
        if ($home === false) {
            throw new RuntimeException('Missing home directory.');
        }
        if ($recheck) {
            confirmPublicRelease(releaseRoot($home), 'readPublicSite');
            exit;
        }
        $key = file_get_contents(__DIR__ . '/release-public.pem');
        if ($key === false || openssl_pkey_get_public($key) === false) {
            throw new RuntimeException('Missing trusted release public key.');
        }
        pollRelease($home, $key, 'readGithub', 'readPublicSite');
    } catch (Throwable $error) {
        fwrite(STDERR, gmdate('Y-m-d\TH:i:s\Z') . ' Pull stopped: ' . $error->getMessage() . PHP_EOL);
        exit(1);
    }
}
