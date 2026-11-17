<?php

declare(strict_types=1);

namespace Acme\WizardDemo\Controller;

use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use TYPO3\CMS\Backend\Attribute\AsController;
use TYPO3\CMS\Core\Http\JsonResponse;

#[AsController]
final readonly class WizardAjaxController
{
    /**
     * Same response shape as playground/mocks/wizard_demo_save.mjs.
     */
    public function saveAction(ServerRequestInterface $request): ResponseInterface
    {
        $data = (array)$request->getParsedBody();
        $title = trim((string)($data['title'] ?? ''));
        return new JsonResponse([
            'success' => true,
            'title' => $title,
            'notify' => ($data['notify'] ?? '') === '1',
        ]);
    }
}
