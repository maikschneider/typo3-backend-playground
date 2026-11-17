<?php

use Acme\WarmupDemo\Controller\CacheWarmupAjaxController;

return [
    'warmup_demo_warmup' => [
        'path' => '/warmup-demo/warmup',
        'target' => CacheWarmupAjaxController::class . '::warmupAction',
    ],
];
