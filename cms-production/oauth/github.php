<?php

declare(strict_types=1);

namespace Lateed\CmsProduction;

use RuntimeException;

function githubRequest(string $url, ?array $body, ?string $token): array
{
    $headers = ['Accept: application/json', 'X-GitHub-Api-Version: 2022-11-28'];
    $options = [
        CURLOPT_USERAGENT => 'LATEED-GAMES-CMS',
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_CONNECTTIMEOUT => 4,
        CURLOPT_TIMEOUT => 8,
    ];
    if ($token !== null) {
        $headers[] = 'Authorization: Bearer ' . $token;
    }
    if ($body !== null) {
        $headers[] = 'Content-Type: application/x-www-form-urlencoded';
        $options[CURLOPT_POST] = true;
        $options[CURLOPT_POSTFIELDS] = http_build_query($body, '', '&', PHP_QUERY_RFC3986);
    }
    $options[CURLOPT_HTTPHEADER] = $headers;
    $request = curl_init($url);
    if ($request === false || !curl_setopt_array($request, $options)) {
        throw new RuntimeException('GitHub request unavailable.');
    }

    $response = curl_exec($request);
    if (!is_string($response) || curl_getinfo($request, CURLINFO_RESPONSE_CODE) !== 200) {
        throw new RuntimeException('GitHub request failed.');
    }
    $result = json_decode($response, true, flags: JSON_THROW_ON_ERROR);
    if (!is_array($result) || isset($result['error'])) {
        throw new RuntimeException('Unexpected GitHub response.');
    }
    return $result;
}
