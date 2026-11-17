<?php

declare(strict_types=1);

namespace Acme\LitElementDemo\Controller;

use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use TYPO3\CMS\Backend\Attribute\AsController;
use TYPO3\CMS\Backend\Template\ModuleTemplateFactory;
use TYPO3\CMS\Core\Page\PageRenderer;

#[AsController]
final readonly class ChecklistController
{
    public function __construct(
        private ModuleTemplateFactory $moduleTemplateFactory,
        private PageRenderer $pageRenderer,
    ) {}

    public function indexAction(ServerRequestInterface $request): ResponseInterface
    {
        // playground/pages/web_litelementdemo.json: "labelFiles"
        $this->pageRenderer->addInlineLanguageLabelFile('EXT:lit_element_demo/Resources/Private/Language/locallang.xlf');

        $view = $this->moduleTemplateFactory->create($request);
        // playground/pages/web_litelementdemo.json: "variables"; the element reads its items as a JSON attribute
        $view->assign('itemsJson', json_encode(ChecklistAjaxController::ITEMS, JSON_THROW_ON_ERROR));
        return $view->renderResponse('Checklist/Index');
    }
}
