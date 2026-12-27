<?php

declare(strict_types=1);

const STATIC_ROOT_FILES = ['index.html', '404.html'];
const STATIC_ROOT_DIRECTORIES = ['_astro', 'ja', 'en'];
const STATIC_NAME = '[a-zA-Z0-9_-][a-zA-Z0-9_.-]*';
const STATIC_EXTENSION = '/\.(?:html|css|js|mjs|json|txt|xml|svg|ico|png|jpe?g|webp|avif|gif|woff2?)\z/i';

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
        if (!preg_match('~\A([a-f0-9]{64})  (' . STATIC_NAME . '(?:/' . STATIC_NAME . ')*)\z~', $line, $match)) {
            throw new RuntimeException('Malformed manifest entry or invalid static path.');
        }

        [, $hash, $path] = $match;
        $root = explode('/', $path, 2);
        $allowed = count($root) === 1
            ? in_array($path, STATIC_ROOT_FILES, true)
            : in_array($root[0], STATIC_ROOT_DIRECTORIES, true) && preg_match(STATIC_EXTENSION, $path) === 1;
        if (!$allowed || isset($files[$path])) {
            throw new RuntimeException('Unexpected or duplicate manifest path: ' . $path);
        }
        $files[$path] = $hash;
    }
    return $files;
}

function verifyStatic(string $static, array $files): void
{
    $directories = ['' => true];
    foreach (array_keys($files) as $file) {
        for ($parent = dirname($file); $parent !== '.'; $parent = dirname($parent)) {
            $directories[$parent] = true;
        }
    }

    foreach (STATIC_ROOT_FILES as $file) {
        if (!isset($files[$file])) {
            throw new RuntimeException('Required manifest file missing: ' . $file);
        }
    }
    foreach (STATIC_ROOT_DIRECTORIES as $directory) {
        if (!isset($directories[$directory])) {
            throw new RuntimeException('Required manifest directory missing: ' . $directory);
        }
    }

    $pending = [''];
    while ($pending !== []) {
        $directory = array_pop($pending);
        $base = $directory === '' ? $static : $static . '/' . $directory;
        foreach (entries($base) as $name) {
            if (!preg_match('~\A' . STATIC_NAME . '\z~', $name)) {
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

function verifyRelease(string $site, string $sha, string $approvedMetadataHash): void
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
    if (($release['sha'] ?? null) !== $sha || !is_string($release['manifestSha256'] ?? null)
        || $manifest === false || !hash_equals($release['manifestSha256'], hash('sha256', $manifest))) {
        throw new RuntimeException('Release SHA or manifest digest mismatch.');
    }

    verifyStatic($static, readManifest($manifest));
}

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}

try {
    if ($argc !== 4 || !preg_match('/\A[a-f0-9]{40}\z/', $argv[2]) || !preg_match('/\A[a-f0-9]{64}\z/', $argv[3])) {
        throw new RuntimeException('Usage: php verify-release.php ABSOLUTE_SITE_DIR APPROVED_COMMIT APPROVED_RELEASE_JSON_SHA256');
    }
    verifyRelease($argv[1], $argv[2], $argv[3]);
    fwrite(STDOUT, 'Release verified: ' . $argv[2] . PHP_EOL);
} catch (Throwable $error) {
    fwrite(STDERR, 'Release rejected: ' . $error->getMessage() . PHP_EOL);
    exit(1);
}
