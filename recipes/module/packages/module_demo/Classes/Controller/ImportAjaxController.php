<?php

declare(strict_types=1);

namespace Acme\ModuleDemo\Controller;

use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use TYPO3\CMS\Backend\Attribute\AsController;
use TYPO3\CMS\Core\Http\JsonResponse;

#[AsController]
final readonly class ImportAjaxController
{
    /**
     * Same response shape as playground/mocks/module_demo_create.mjs.
     */
    public function createAction(ServerRequestInterface $request): ResponseInterface
    {
        $data = (array)$request->getParsedBody();
        $title = trim((string)($data['title'] ?? ''));
        if ($title === '') {
            return new JsonResponse(['success' => false, 'error' => 'title is required'], 400);
        }
        return new JsonResponse([
            'success' => true,
            'import' => [
                'uid' => random_int(100, 999),
                'title' => $title,
                'source' => trim((string)($data['source'] ?? '')),
                'status' => 'pending',
                'lastRun' => '',
            ],
        ]);
    }

    /**
     * Same response shape as playground/mocks/module_demo_delete.mjs.
     */
    public function deleteAction(ServerRequestInterface $request): ResponseInterface
    {
        $data = (array)$request->getParsedBody();
        $uids = array_map(intval(...), array_filter(explode(',', (string)($data['uids'] ?? ''))));
        return new JsonResponse(['success' => true, 'deleted' => array_values($uids)]);
    }
}
