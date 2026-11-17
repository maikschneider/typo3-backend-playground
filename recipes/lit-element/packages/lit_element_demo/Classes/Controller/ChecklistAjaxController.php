<?php

declare(strict_types=1);

namespace Acme\LitElementDemo\Controller;

use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use TYPO3\CMS\Backend\Attribute\AsController;
use TYPO3\CMS\Core\Http\JsonResponse;

#[AsController]
final readonly class ChecklistAjaxController
{
    public const ITEMS = [
        ['id' => 1, 'title' => 'Freeze content changes', 'done' => true],
        ['id' => 2, 'title' => 'Run the link checker', 'done' => false],
        ['id' => 3, 'title' => 'Notify the editors', 'done' => false],
    ];

    /**
     * Same response shape as playground/mocks/lit_element_demo_toggle.mjs.
     */
    public function toggleAction(ServerRequestInterface $request): ResponseInterface
    {
        $data = (array)$request->getParsedBody();
        $id = (int)($data['id'] ?? 0);
        foreach (self::ITEMS as $item) {
            if ($item['id'] === $id) {
                return new JsonResponse(['item' => ['done' => (bool)($data['done'] ?? false)] + $item]);
            }
        }
        return new JsonResponse(['error' => 'unknown item'], 404);
    }
}
