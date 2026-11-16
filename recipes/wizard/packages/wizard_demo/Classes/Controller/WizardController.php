<?php

declare(strict_types=1);

namespace Acme\WizardDemo\Controller;

use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use TYPO3\CMS\Backend\Attribute\AsController;
use TYPO3\CMS\Backend\Template\ModuleTemplateFactory;
use TYPO3\CMS\Core\Page\PageRenderer;

#[AsController]
final readonly class WizardController
{
    public function __construct(
        private ModuleTemplateFactory $moduleTemplateFactory,
        private PageRenderer $pageRenderer,
    ) {}

    public function indexAction(ServerRequestInterface $request): ResponseInterface
    {
        // playground/pages/web_wizarddemo.json: "labelFiles"
        $this->pageRenderer->addInlineLanguageLabelFile('EXT:wizard_demo/Resources/Private/Language/locallang.xlf');

        $view = $this->moduleTemplateFactory->create($request);
        // playground/pages/web_wizarddemo.json: "variables"
        $view->assign('recentRuns', [
            ['title' => 'Spring campaign', 'steps' => 3, 'notify' => true],
            ['title' => 'Newsletter import', 'steps' => 3, 'notify' => false],
        ]);
        return $view->renderResponse('Wizard/Index');
    }
}
