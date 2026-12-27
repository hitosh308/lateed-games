<?php

declare(strict_types=1);

namespace Lateed\CmsProduction;

use RuntimeException;

function githubRequest(string $url, ?array $body, ?string $token): array
{
    $appToken = 'ghu_mock_web010a_owner';
    $owner = ['id' => 42, 'type' => 'User'];
    if ($url === 'https://github.com/login/oauth/access_token') {
        if (
            ($body['client_id'] ?? null) !== 'mock-only-id'
            || ($body['client_secret'] ?? null) !== 'mock-only-secret'
            || ($body['redirect_uri'] ?? null) !== 'https://lateed-games.com/cms-oauth/callback.php'
            || $token !== null
            || !is_string($body['code_verifier'] ?? null)
            || !hash_equals(hash('sha256', $body['code_verifier']), $body['code'] ?? '')
        ) {
            throw new RuntimeException('Unexpected token request.');
        }
        return ['access_token' => $appToken, 'token_type' => 'bearer', 'scope' => '', 'expires_in' => 28800];
    }

    if ($token !== $appToken || $body !== null) {
        throw new RuntimeException('Unexpected GitHub credential.');
    }

    return match ($url) {
        'https://api.github.com/user' => $owner,
        'https://api.github.com/user/installations?per_page=2' => [
            'total_count' => 1,
            'installations' => [[
                'id' => 7, 'repository_selection' => 'selected', 'account' => $owner,
                'permissions' => ['metadata' => 'read', 'contents' => 'write', 'pull_requests' => 'write'],
            ]],
        ],
        'https://api.github.com/user/installations/7/repositories?per_page=2' => [
            'total_count' => 1, 'repositories' => [['id' => 101]],
        ],
        'https://api.github.com/repos/hitosh308/lateed-games' => [
            'id' => 101, 'full_name' => 'hitosh308/lateed-games', 'private' => false,
            'permissions' => ['push' => true], 'owner' => $owner,
        ],
        default => throw new RuntimeException('Unexpected GitHub endpoint.'),
    };
}
