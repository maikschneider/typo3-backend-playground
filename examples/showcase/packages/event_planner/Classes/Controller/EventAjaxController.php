<?php

declare(strict_types=1);

namespace Acme\EventPlanner\Controller;

use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use TYPO3\CMS\Backend\Attribute\AsController;
use TYPO3\CMS\Core\Http\JsonResponse;

/**
 * Stubs with the response shapes of playground/mocks/event_planner_*.mjs. The real implementation reads events
 * with a repository and creates them with the DataHandler, checking the user's access to the page.
 */
#[AsController]
final readonly class EventAjaxController
{
    public function listAction(ServerRequestInterface $request): ResponseInterface
    {
        $pageId = (int)($request->getQueryParams()['id'] ?? 0);
        return new JsonResponse(['events' => $this->findEvents($pageId)]);
    }

    public function createAction(ServerRequestInterface $request): ResponseInterface
    {
        $data = (array)$request->getParsedBody();
        $pageId = (int)($data['pid'] ?? 0);
        $title = trim((string)($data['title'] ?? ''));
        if ($pageId === 0 || $title === '') {
            return new JsonResponse(['success' => false, 'error' => 'pid and title are required'], 400);
        }
        return new JsonResponse([
            'success' => true,
            'event' => [
                'uid' => random_int(100, 999),
                'pid' => $pageId,
                'title' => $title,
                'date' => (string)($data['date'] ?? ''),
                'category' => (string)($data['category'] ?? 'meetup'),
                'published' => ($data['published'] ?? '0') === '1',
            ],
        ]);
    }

    /**
     * @return list<array{uid: int, pid: int, title: string, date: string, category: string, published: bool}>
     */
    private function findEvents(int $pageId): array
    {
        return [];
    }
}
