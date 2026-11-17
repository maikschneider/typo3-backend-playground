<?php

declare(strict_types=1);

namespace Acme\AjaxActionDemo\Controller;

use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use TYPO3\CMS\Backend\Attribute\AsController;
use TYPO3\CMS\Core\Http\JsonResponse;

#[AsController]
final readonly class CacheWarmupAjaxController
{
    /**
     * Same response shape as playground/mocks/ajax_action_demo_warmup.mjs.
     */
    public function warmupAction(ServerRequestInterface $request): ResponseInterface
    {
        $site = (string)(((array)$request->getParsedBody())['site'] ?? '');
        $warmedUpPages = ['main' => 128, 'shop' => 342];
        if (!isset($warmedUpPages[$site])) {
            return new JsonResponse(['success' => false, 'site' => $site]);
        }
        return new JsonResponse(['success' => true, 'site' => $site, 'pages' => $warmedUpPages[$site]]);
    }
}
