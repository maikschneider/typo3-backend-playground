<?php

declare(strict_types=1);

namespace Acme\AjaxActionDemo\Controller;

use Psr\Http\Message\ResponseInterface;
use Psr\Http\Message\ServerRequestInterface;
use TYPO3\CMS\Backend\Attribute\AsController;
use TYPO3\CMS\Backend\Template\ModuleTemplateFactory;
use TYPO3\CMS\Core\Page\PageRenderer;

#[AsController]
final readonly class CacheWarmupController
{
    public function __construct(
        private ModuleTemplateFactory $moduleTemplateFactory,
        private PageRenderer $pageRenderer,
    ) {}

    public function indexAction(ServerRequestInterface $request): ResponseInterface
    {
        // playground/pages/web_ajaxactiondemo.json: "labelFiles"
        $this->pageRenderer->addInlineLanguageLabelFile('EXT:ajax_action_demo/Resources/Private/Language/locallang.xlf');

        $view = $this->moduleTemplateFactory->create($request);
        // playground/pages/web_ajaxactiondemo.json: "variables"
        $view->assign('sites', [
            ['identifier' => 'main', 'title' => 'Main site', 'base' => 'https://www.example.com/', 'cachedPages' => 12],
            ['identifier' => 'shop', 'title' => 'Shop', 'base' => 'https://shop.example.com/', 'cachedPages' => 0],
            ['identifier' => 'archive', 'title' => 'Archive', 'base' => 'https://archive.example.com/', 'cachedPages' => 0],
        ]);
        return $view->renderResponse('CacheWarmup/Index');
    }
}
