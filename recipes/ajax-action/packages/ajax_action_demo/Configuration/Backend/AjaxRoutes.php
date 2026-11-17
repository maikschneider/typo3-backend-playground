<?php

use Acme\AjaxActionDemo\Controller\CacheWarmupAjaxController;

return [
    'ajax_action_demo_warmup' => [
        'path' => '/ajax-action-demo/warmup',
        'target' => CacheWarmupAjaxController::class . '::warmupAction',
    ],
];
