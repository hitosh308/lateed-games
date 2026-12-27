<?php

declare(strict_types=1);

namespace Lateed\CmsPrototype;

use Throwable;

require_once __DIR__ . '/http.php';

try {
    $config = prepare();
    if (!startAllowed($config, $_GET, $_SERVER) || !session_regenerate_id(true)) {
        rejectRequest();
    }
    $url = begin($config, $_SESSION, time());
    session_write_close();
    header('Location: ' . $url, true, 302);
} catch (Throwable) {
    rejectRequest();
}
