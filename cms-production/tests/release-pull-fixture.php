<?php

declare(strict_types=1);

require_once __DIR__ . '/../pull-release.php';

$home = getenv('HOME');
$fixture = json_decode(file_get_contents($home . '/remote.json'), true, flags: JSON_THROW_ON_ERROR);
$key = file_get_contents($home . '/fixture-public.pem');
umask(0077);
try {
    $lock = null;
    if (!empty($fixture['busy'])) {
        $lock = fopen($home . '/lateed-games-releases/.pull-lock', 'c');
        flock($lock, LOCK_EX);
    }
    $fetchPublic = static function (string $url, $output, int $limit) use ($home, $fixture): int {
        if (!preg_match('~\Ahttps://lateed-games\.com(/release\.json|/ja/|/en/)\?release-check=[a-f0-9]{40}-[a-f0-9]{16}\z~', $url, $match)) {
            throw new RuntimeException('Unexpected public URL.');
        }
        $path = $match[1];
        file_put_contents($home . '/https-requests', $path . PHP_EOL, FILE_APPEND);
        $response = $fixture['https'][$path] ?? [];
        if (!empty($response['offline'])) {
            throw new RuntimeException('Simulated HTTPS transport failure.');
        }
        $body = $response['body'] ?? file_get_contents(
            $home . '/www/lateed-games' . ($path === '/release.json' ? $path : $path . 'index.html')
        );
        if (strlen($body) > $limit) {
            throw new RuntimeException('Simulated HTTPS size limit.');
        }
        fwrite($output, $body);
        return $response['status'] ?? 200;
    };
    if (($argv[1] ?? null) === '--verify-https') {
        confirmPublicRelease(releaseRoot($home), $fetchPublic);
        exit;
    }
    pollRelease($home, $key, static function (string $url, $output, int $limit) use ($home, $fixture): int {
        file_put_contents($home . '/requests', $url . PHP_EOL, FILE_APPEND);
        if ($url === API . '/releases/latest') {
            if (!empty($fixture['offline'])) {
                throw new RuntimeException('Simulated transport failure.');
            }
            fwrite($output, json_encode($fixture['release'], JSON_THROW_ON_ERROR));
            return $fixture['status'] ?? 200;
        }
        if ($url === API . '/git/ref/tags/' . $fixture['release']['tag_name']) {
            fwrite($output, json_encode($fixture['ref'], JSON_THROW_ON_ERROR));
            return 200;
        }
        if ($url === $fixture['release']['assets'][0]['browser_download_url']) {
            $input = fopen($fixture['archive'], 'rb');
            stream_copy_to_stream($input, $output, $limit + 1);
            fclose($input);
            return $fixture['zipStatus'] ?? 200;
        }
        throw new RuntimeException('Unexpected test URL.');
    }, $fetchPublic);
} catch (Throwable $error) {
    fwrite(STDERR, $error->getMessage() . PHP_EOL);
    exit(1);
}
