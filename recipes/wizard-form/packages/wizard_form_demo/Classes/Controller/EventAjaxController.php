<?php

declare(strict_types=1);

namespace Acme\WizardFormDemo\Controller;

use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use TYPO3\CMS\Backend\Attribute\AsController;
use TYPO3\CMS\Core\Http\JsonResponse;
use TYPO3\CMS\Core\Registry;

/**
 * Same response shapes and validation rules as playground/mocks/wizard_form_demo_*.mjs. The events live in the
 * system registry so the prototype works in TYPO3 without a database table; a real extension stores records with
 * the DataHandler and checks the user's access first.
 */
#[AsController]
final readonly class EventAjaxController
{
    public const CATEGORIES = ['conference', 'workshop', 'meetup'];
    public const TITLE_MAX_LENGTH = 100;

    /** playground/state.json */
    private const SAMPLE_EVENTS = [
        ['uid' => 1, 'title' => 'Spring product launch', 'date' => '2027-03-18', 'category' => 'conference', 'published' => true],
        ['uid' => 2, 'title' => 'Accessibility basics', 'date' => '2027-02-11', 'category' => 'workshop', 'published' => false],
    ];

    public function __construct(
        private Registry $registry,
    ) {}

    public function listAction(ServerRequestInterface $request): ResponseInterface
    {
        return new JsonResponse(['events' => $this->findEvents()]);
    }

    public function createAction(ServerRequestInterface $request): ResponseInterface
    {
        $data = (array)$request->getParsedBody();
        $event = [
            'title' => trim((string)($data['title'] ?? '')),
            'date' => (string)($data['date'] ?? ''),
            'category' => (string)($data['category'] ?? ''),
            'published' => ($data['published'] ?? '0') === '1',
        ];
        $errors = $this->validate($event);
        if ($errors !== []) {
            return new JsonResponse(['success' => false, 'errors' => $errors], 400);
        }

        $events = $this->findEvents();
        $event = ['uid' => max([0, ...array_column($events, 'uid')]) + 1] + $event;
        $events[] = $event;
        $this->registry->set('wizard_form_demo', 'events', $events);
        return new JsonResponse(['success' => true, 'event' => $event]);
    }

    /**
     * @param array{title: string, date: string, category: string, published: bool} $event
     * @return list<string> the names of the invalid fields
     */
    private function validate(array $event): array
    {
        $errors = [];
        if ($event['title'] === '' || mb_strlen($event['title']) > self::TITLE_MAX_LENGTH) {
            $errors[] = 'title';
        }
        $date = \DateTimeImmutable::createFromFormat('!Y-m-d', $event['date']);
        if ($date === false || $date->format('Y-m-d') !== $event['date']) {
            $errors[] = 'date';
        }
        if (!in_array($event['category'], self::CATEGORIES, true)) {
            $errors[] = 'category';
        }
        return $errors;
    }

    /**
     * @return list<array{uid: int, title: string, date: string, category: string, published: bool}>
     */
    private function findEvents(): array
    {
        return $this->registry->get('wizard_form_demo', 'events', self::SAMPLE_EVENTS);
    }
}
