<?php

declare(strict_types=1);

function staticLayout(): array
{
    static $layout;
    return $layout ??= json_decode(file_get_contents(__DIR__ . '/release-layout.json'), true, flags: JSON_THROW_ON_ERROR);
}

function staticName(string $name): bool
{
    return preg_match('~\A' . staticLayout()['name'] . '\z~', $name) === 1;
}

function staticAsset(string $root, string $name): bool
{
    $extensions = staticLayout()['directories'][$root] ?? null;
    // Apache can interpret intermediate filename extensions as handlers.
    return $extensions !== null
        && preg_match('~\.(?:' . staticLayout()['executableExtensions'] . ')(?:\.|\z)~i', $name) === 0
        && preg_match('~\.(?:' . $extensions . ')\z~i', $name) === 1;
}

function digest(string $path): string
{
    $hash = hash_file('sha256', $path);
    if ($hash === false) {
        throw new RuntimeException('Cannot hash a release file.');
    }
    return $hash;
}

function entries(string $directory): array
{
    $names = scandir($directory);
    if ($names === false) {
        throw new RuntimeException('Cannot list a release directory.');
    }
    return array_values(array_diff($names, ['.', '..']));
}

function readManifest(string $contents): array
{
    if ($contents === '' || !str_ends_with($contents, "\n")) {
        throw new RuntimeException('Malformed file manifest.');
    }

    $files = [];
    foreach (explode("\n", substr($contents, 0, -1)) as $line) {
        if (!preg_match('~\A([a-f0-9]{64})  (.+)\z~', $line, $match)) {
            throw new RuntimeException('Malformed manifest entry or invalid static path.');
        }

        [, $hash, $path] = $match;
        $segments = explode('/', $path);
        foreach ($segments as $name) {
            if (!staticName($name)) {
                throw new RuntimeException('Malformed manifest entry or invalid static path.');
            }
        }
        $allowed = count($segments) === 1
            ? in_array($path, staticLayout()['files'], true)
            : staticAsset($segments[0], basename($path));
        if (!$allowed || isset($files[$path])) {
            throw new RuntimeException('Unexpected or duplicate manifest path: ' . $path);
        }
        $files[$path] = $hash;
    }
    return $files;
}

function verifyStatic(string $static, array $files, bool $live = false): void
{
    $directories = ['' => true];
    foreach (array_keys($files) as $file) {
        for ($parent = dirname($file); $parent !== '.'; $parent = dirname($parent)) {
            $directories[$parent] = true;
        }
    }

    foreach (staticLayout()['files'] as $file) {
        if (!isset($files[$file])) {
            throw new RuntimeException('Required manifest file missing: ' . $file);
        }
    }
    foreach (array_keys(staticLayout()['directories']) as $directory) {
        if (!isset($directories[$directory])) {
            throw new RuntimeException('Required manifest directory missing: ' . $directory);
        }
    }

    $pending = [''];
    while ($pending !== []) {
        $directory = array_pop($pending);
        $base = $directory === '' ? $static : $static . '/' . $directory;
        $names = $live && $directory === ''
            ? [...staticLayout()['files'], ...array_keys(staticLayout()['directories'])]
            : entries($base);
        foreach ($names as $name) {
            if (!staticName($name)) {
                throw new RuntimeException('Invalid name in the static tree.');
            }
            $path = $directory === '' ? $name : $directory . '/' . $name;
            $absolute = $base . '/' . $name;
            if (is_link($absolute)) {
                throw new RuntimeException('Symbolic link in the static tree: ' . $path);
            }
            if (is_dir($absolute) && isset($directories[$path]) && !isset($files[$path])) {
                $pending[] = $path;
                continue;
            }
            if (!is_file($absolute) || !isset($files[$path]) || isset($directories[$path])) {
                throw new RuntimeException('Unexpected static entry or file type: ' . $path);
            }
            if (!hash_equals($files[$path], digest($absolute))) {
                throw new RuntimeException('Static file digest mismatch: ' . $path);
            }
            unset($files[$path]);
        }
    }
    if ($files !== []) {
        throw new RuntimeException('Missing static file: ' . array_key_first($files));
    }
}

function verifyRelease(string $site, string $sha, string $approvedMetadataHash): array
{
    if (realpath($site) !== $site || !is_dir($site)) {
        throw new RuntimeException('Expected an absolute, canonical release directory.');
    }
    if (entries($site) !== ['SHA256SUMS', 'release.json', 'static']) {
        throw new RuntimeException('Unexpected or missing release entries.');
    }

    $metadataFile = $site . '/release.json';
    $manifestFile = $site . '/SHA256SUMS';
    $static = $site . '/static';
    if (is_link($metadataFile) || !is_file($metadataFile) || is_link($manifestFile) || !is_file($manifestFile)
        || is_link($static) || !is_dir($static)) {
        throw new RuntimeException('Unexpected release metadata or static file type.');
    }

    $metadata = file_get_contents($metadataFile);
    if ($metadata === false || !hash_equals($approvedMetadataHash, hash('sha256', $metadata))) {
        throw new RuntimeException('Release metadata differs from the approved SHA-256.');
    }
    $release = json_decode($metadata, true, flags: JSON_THROW_ON_ERROR);
    $manifest = file_get_contents($manifestFile);
    if (($release['mode'] ?? null) !== 'release'
        || !is_string($release['ci'] ?? null)
        || !preg_match('~\Ahttps://github\.com/hitosh308/lateed-games/actions/runs/[0-9]+\z~', $release['ci'])) {
        throw new RuntimeException('Expected production release metadata.');
    }
    if (($release['sha'] ?? null) !== $sha || !is_string($release['manifestSha256'] ?? null)
        || $manifest === false || !hash_equals($release['manifestSha256'], hash('sha256', $manifest))) {
        throw new RuntimeException('Release SHA or manifest digest mismatch.');
    }

    $files = readManifest($manifest);
    verifyStatic($static, $files);
    if (file_get_contents($static . '/robots.txt') !== staticLayout()['robots']) {
        throw new RuntimeException('Expected release robots.txt. Preview cannot be deployed.');
    }
    return $files;
}

function checkLiveDirectory(string $directory, string $root): void
{
    foreach (entries($directory) as $name) {
        $path = $directory . '/' . $name;
        if (!staticName($name) || is_link($path)) {
            throw new RuntimeException('Unsafe entry in managed live directory: ' . $path);
        }
        if (is_dir($path)) {
            checkLiveDirectory($path, $root);
        } elseif (!staticAsset($root, $name) || !is_file($path) || stat($path)['nlink'] !== 1) {
            throw new RuntimeException('Unexpected file in managed live directory: ' . $path);
        }
    }
}

function checkLive(string $web): void
{
    if (realpath($web) !== $web || !is_dir($web)) {
        throw new RuntimeException('Expected the canonical live directory.');
    }
    foreach ([...staticLayout()['files'], 'release.json'] as $file) {
        $path = $web . '/' . $file;
        if (is_link($path) || (file_exists($path) && (!is_file($path) || stat($path)['nlink'] !== 1))) {
            throw new RuntimeException('Unexpected live file type: ' . $path);
        }
    }
    foreach (array_keys(staticLayout()['directories']) as $root) {
        $path = $web . '/' . $root;
        if (is_link($path) || (file_exists($path) && !is_dir($path))) {
            throw new RuntimeException('Unexpected live directory type: ' . $path);
        }
        if (is_dir($path)) {
            checkLiveDirectory($path, $root);
        }
    }
}

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') !== __FILE__) {
    return;
}

try {
    if ($argc === 2 && in_array($argv[1], ['--files', '--directories'], true)) {
        $layout = staticLayout();
        $roots = $argv[1] === '--files' ? $layout['files'] : array_keys($layout['directories']);
        fwrite(STDOUT, implode("\n", $roots) . PHP_EOL);
        exit;
    }

    if (!in_array($argc, [4, 6], true)
        || !preg_match('/\A[a-f0-9]{40}\z/', $argv[2]) || !preg_match('/\A[a-f0-9]{64}\z/', $argv[3])
        || ($argc === 6 && !in_array($argv[4], ['--check-live', '--verify-live'], true))) {
        throw new RuntimeException('Usage: php verify-release.php ABSOLUTE_SITE_DIR APPROVED_COMMIT APPROVED_RELEASE_JSON_SHA256 [--check-live|--verify-live WEB_DIR]');
    }
    $files = verifyRelease($argv[1], $argv[2], $argv[3]);
    if ($argc === 6) {
        checkLive($argv[5]);
        if ($argv[4] === '--verify-live') {
            verifyStatic($argv[5], $files, live: true);
            if (!hash_equals($argv[3], digest($argv[5] . '/release.json'))) {
                throw new RuntimeException('Live release metadata differs from the approved SHA-256.');
            }
        }
    }
    fwrite(STDOUT, 'Release verified: ' . $argv[2] . PHP_EOL);
} catch (Throwable $error) {
    fwrite(STDERR, 'Release rejected: ' . $error->getMessage() . PHP_EOL);
    exit(1);
}
