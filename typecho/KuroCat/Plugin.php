<?php

namespace TypechoPlugin\KuroCat;

use Typecho\Common;
use Typecho\Config;
use Typecho\Plugin\PluginInterface;
use Typecho\Widget\Helper\Form;
use Typecho\Widget\Helper\Form\Element\Checkbox;
use Typecho\Widget\Helper\Form\Element\Radio;
use Typecho\Widget\Helper\Form\Element\Select;
use Typecho\Widget\Helper\Form\Element\Text;
use Typecho\Widget\Helper\Form\Element\Textarea;
use Widget\Options;

if (!defined('__TYPECHO_ROOT_DIR__')) {
    exit;
}

/**
 * KuroCat 黑猫桌宠 — 在博客前台角落显示一只可交互的 Canvas 黑猫
 *
 * 支持指针跟随、摸头、拖拽、页面内键盘响应、按键计数、眩晕/生气等情绪状态与多套 .kurocat 皮肤。
 *
 * @package KuroCat
 * @author chanke17
 * @version 1.3.1
 * @since 1.3.0
 * @link https://kurocat.cc/
 */
class Plugin implements PluginInterface
{
    /** 插件版本，同时用于静态资源 cache-busting */
    public const VERSION = '1.3.1';

    /** 最低 Typecho 版本（仅供阅读；实际启停检查由头注释 @since 完成） */
    public const MIN_TYPECHO_VERSION = '1.3.0';

    /** 插件身份，必须与目录名、命名空间段完全一致 */
    private const NAME = 'KuroCat';

    /** 单个皮肤文件大小上限：2 MB */
    private const SKIN_MAX_BYTES = 2097152;

    /** 逻辑画布尺寸 */
    private const CANVAS_WIDTH = 360;
    private const CANVAS_HEIGHT = 320;

    /** @var array<string, array{label: string, file: string|null}>|null */
    private static $skinIndex = null;

    /** @var array<string, array{label: string, file: string|null}>|null */
    private static $validatedSkins = null;

    /**
     * 启用时注册钩子。回调写入 options.plugins（JSON），每个请求由 Widget\Init 重放。
     */
    public static function activate()
    {
        \Typecho\Plugin::factory('Widget\Archive')->header = [self::class, 'header'];
        \Typecho\Plugin::factory('Widget\Archive')->footer = [self::class, 'footer'];
    }

    /**
     * 禁用。钩子回调与 plugin:KuroCat / _plugin:KuroCat 由 Typecho 自动清理；
     * 本插件没有路由、Action、后台面板或数据表需要手动撤销。
     */
    public static function deactivate()
    {
    }

    /**
     * 全站配置表单。每个元素的 name 就是设置键，第三个参数是启用时保存的默认值。
     *
     * @param Form $form 配置面板
     */
    public static function config(Form $form)
    {
        $position = new Radio(
            'position',
            ['left' => _t('左侧'), 'right' => _t('右侧')],
            'left',
            _t('显示位置'),
            _t('桌宠显示在页面左下角或右下角')
        );
        $form->addInput($position);

        // 0.5–2.0 必须用 Text：Number 在浏览器按整数校验，不能输入小数。
        $scale = new Text(
            'scale',
            null,
            '1',
            _t('常规屏幕缩放比例'),
            _t('视口宽度 ≥500px 时使用，0.5 到 2 之间的小数，默认 1')
        );
        $scale->addRule('required', _t('请填写常规屏幕缩放比例'));
        $scale->addRule('isFloat', _t('常规屏幕缩放比例必须是数字'));
        $scale->addRule(
            'regexp',
            _t('常规屏幕缩放比例需在 0.5 到 2 之间'),
            '/^(?:0\.[5-9]\d*|1(?:\.\d+)?|2(?:\.0+)?)$/'
        );
        $form->addInput($scale);

        $scaleMobile = new Text(
            'scale_mobile',
            null,
            '1',
            _t('小屏幕缩放比例'),
            _t('视口宽度 <500px 且未隐藏时使用，0.5 到 2 之间的小数，默认 1')
        );
        $scaleMobile->addRule('required', _t('请填写小屏幕缩放比例'));
        $scaleMobile->addRule('isFloat', _t('小屏幕缩放比例必须是数字'));
        $scaleMobile->addRule(
            'regexp',
            _t('小屏幕缩放比例需在 0.5 到 2 之间'),
            '/^(?:0\.[5-9]\d*|1(?:\.\d+)?|2(?:\.0+)?)$/'
        );
        $form->addInput($scaleMobile);

        $dizzyThreshold = new Text(
            'dizzy_threshold',
            null,
            '3.6',
            _t('眩晕阈值（秒）'),
            _t('持续快速晃动鼠标多少秒后触发眩晕；1 到 10 秒，默认 3.6')
        );
        $dizzyThreshold->addRule('required', _t('请填写眩晕阈值'));
        $dizzyThreshold->addRule('isFloat', _t('眩晕阈值必须是数字'));
        $dizzyThreshold->addRule(
            'regexp',
            _t('眩晕阈值需在 1 到 10 秒之间'),
            '/^(?:[1-9](?:\.\d+)?|10(?:\.0+)?)$/'
        );
        $form->addInput($dizzyThreshold);

        // Select 在 1.3.0 必须传非 null 的 label，否则设置页 500。
        $saved = self::settings();
        $aliases = null !== $saved ? self::parseSkinNames((string) ($saved->skin_names ?? '')) : [];
        $skinOptions = self::skinOptions(true, $aliases);
        $switchSkinOptions = self::switchSkinOptions(true, $aliases);

        $skin = new Select(
            'skin',
            $skinOptions,
            self::defaultSkin(),
            _t('默认皮肤'),
            _t('内置皮肤来自 skins/official.json，额外皮肤为 skins/*.kurocat（formatVersion 1/2）')
        );
        $form->addInput($skin);

        $form->addInput(new Checkbox(
            'switch_skins',
            $switchSkinOptions,
            array_keys($switchSkinOptions),
            _t('可切换的皮肤集合'),
            _t('勾选允许访客通过换猫按钮/访问随机皮肤使用的皮肤；每个名称下方显示皮肤 id；全部不选则不显示换猫按钮，也不随机；默认全选')
        ));

        $form->addInput(new Textarea(
            'skin_names',
            null,
            '',
            _t('皮肤重命名'),
            _t('每行「皮肤id: 新名称」，例如 siamese: 暹罗；留空使用原名称，未知 id 忽略，# 开头为注释')
        ));

        $form->addInput(new Radio(
            'keyboard',
            ['1' => _t('开启'), '0' => _t('关闭')],
            '1',
            _t('响应页面键盘'),
            _t('仅在页面获得焦点时生效，忽略输入框和组合键')
        ));

        $form->addInput(new Radio(
            'show_keys',
            ['1' => _t('开启'), '0' => _t('关闭')],
            '1',
            _t('显示按键计数'),
            _t('在桌宠旁显示当前页面累计按键次数，刷新后归零')
        ));

        $form->addInput(new Text(
            'keys_label',
            null,
            'KEYS',
            _t('按键计数文案'),
            _t('显示在计数数字前的文字，默认 KEYS；留空只显示数字')
        ));

        $form->addInput(new Radio(
            'hide_mobile',
            ['1' => _t('开启'), '0' => _t('关闭')],
            '1',
            _t('小屏幕隐藏'),
            _t('视口宽度小于 500px 时隐藏桌宠')
        ));

        $form->addInput(new Radio(
            'draggable',
            ['1' => _t('开启'), '0' => _t('关闭')],
            '1',
            _t('允许拖动'),
            _t('访客可以按住桌宠拖动位置')
        ));

        $form->addInput(new Radio(
            'allow_hide',
            ['1' => _t('开启'), '0' => _t('关闭')],
            '1',
            _t('允许访客隐藏'),
            _t('访客可以隐藏桌宠，选择保存在其浏览器本地')
        ));

        $form->addInput(new Radio(
            'allow_switch',
            ['1' => _t('开启'), '0' => _t('关闭')],
            '1',
            _t('访客换猫按钮'),
            _t('在桌宠旁显示换猫按钮，访客可循环切换皮肤')
        ));

        $form->addInput(new Radio(
            'random_skin',
            ['1' => _t('开启'), '0' => _t('关闭')],
            '0',
            _t('访问随机皮肤'),
            _t('每次页面加载从全部可用皮肤中随机选择；访客手动选择在当前会话内优先')
        ));

        $form->addInput(new Radio(
            'messages_enabled',
            ['1' => _t('开启'), '0' => _t('关闭')],
            '1',
            _t('弹出消息'),
            _t('显示欢迎、来源、时间小贴士、摸头回应与换猫提示')
        ));

        $defaultMessagesJson = json_encode(
            self::defaultMessagesText(),
            JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_UNESCAPED_UNICODE
        );
        if (false === $defaultMessagesJson) {
            $defaultMessagesJson = '""';
        }
        $messagesDescription = _t('每行一条，格式「类型: 文案」。类型：welcome、touch、skin、referer、morning、afternoon、evening、night；skin 支持 {name}，referer 支持 {host}。留空使用内置默认文案；填写后只显示配置了的类型。')
            . '<br><button type="button" class="btn kurocat-load-defaults">' . _t('载入默认文案') . '</button>'
            . '<script>(function(){var b=document.querySelector(".kurocat-load-defaults");var t=document.querySelector(\'textarea[name="messages"]\');if(b&&t){b.addEventListener("click",function(){t.value=' . $defaultMessagesJson . ';t.focus();});}})();</script>';

        $form->addInput(new Textarea(
            'messages',
            null,
            '',
            _t('消息配置'),
            $messagesDescription
        ));
    }

    /**
     * 个人配置。没有个人设置时保持方法体为空，后台不会显示个人设置表单。
     *
     * @param Form $form
     */
    public static function personalConfig(Form $form)
    {
    }

    /**
     * Widget\Archive 的 header 钩子：Typecho 先输出内置 head，再调用本方法。
     * 返回值会被忽略，必须自己 echo；输出落在主题 </head> 之前。
     *
     * @param string $header 已经输出的内置头部字符串
     * @param \Widget\Archive $archive 当前 Archive 实例
     */
    public static function header($header, \Widget\Archive $archive)
    {
        if (!self::shouldRender() || null === self::settings()) {
            return;
        }

        $url = self::assetUrl('static/kurocat.css', Options::alloc(), true);

        echo '<link rel="stylesheet" id="kurocat-style" href="'
            . htmlspecialchars($url, ENT_QUOTES, 'UTF-8') . '">' . "\n";
    }

    /**
     * Widget\Archive 的 footer 钩子：返回值会被忽略，必须自己 echo；
     * 输出落在主题 </body> 之前（主题必须调用 $this->footer()）。
     *
     * @param \Widget\Archive $archive 当前 Archive 实例
     */
    public static function footer(\Widget\Archive $archive)
    {
        if (!self::shouldRender()) {
            return;
        }

        $config = self::settings();
        if (null === $config) {
            return;
        }

        $options = Options::alloc();
        $skin = self::resolveSkin($config);
        $availableSkins = array_map('strval', array_keys(self::discoverSkins(false)));
        $skinNames = array_intersect_key(
            self::parseSkinNames((string) ($config->skin_names ?? '')),
            array_flip($availableSkins)
        );
        $switchSkins = self::switchSkinIds($config);
        $showKeys = self::flag($config, 'show_keys', '1');
        $keysLabel = self::keysLabel($config);
        $messagesRaw = (string) ($config->messages ?? '');
        $messages = self::parseMessages($messagesRaw);
        $settings = [
            'position' => 'right' === (string) ($config->position ?? 'left') ? 'right' : 'left',
            'scale' => self::resolveScale($config, 'scale'),
            'scaleMobile' => self::resolveScale($config, 'scale_mobile'),
            'dizzyThreshold' => self::resolveDizzyThreshold($config),
            'skin' => $skin,
            'skinNames' => (object) $skinNames,
            'switchSkins' => $switchSkins,
            'keyboard' => self::flag($config, 'keyboard', '1'),
            'showKeys' => $showKeys,
            'keysLabel' => $keysLabel,
            'hideMobile' => self::flag($config, 'hide_mobile', '1'),
            'draggable' => self::flag($config, 'draggable', '1'),
            'allowHide' => self::flag($config, 'allow_hide', '1'),
            'allowSwitch' => self::flag($config, 'allow_switch', '1'),
            'randomSkin' => self::flag($config, 'random_skin', '0'),
            'messagesEnabled' => self::flag($config, 'messages_enabled', '1'),
            'messages' => (object) $messages,
            'messagesCustom' => '' !== trim($messagesRaw),
            'manifest' => self::assetUrl('skins/official.json', $options, true),
            'extraSkins' => (object) self::extraSkinUrls($options),
            'version' => self::VERSION,
            'canvas' => ['width' => self::CANVAS_WIDTH, 'height' => self::CANVAS_HEIGHT],
        ];

        $json = json_encode(
            $settings,
            JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_INVALID_UTF8_SUBSTITUTE
        );
        if (false === $json) {
            $json = '{}';
        }
        $jsonLiteral = json_encode(
            $json,
            JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT | JSON_INVALID_UTF8_SUBSTITUTE
        );
        if (false === $jsonLiteral) {
            $jsonLiteral = '"{}"';
        }

        $keysClass = 'kurocat-keys' . ('1' === $showKeys ? '' : ' kurocat-keys-off');
        $keysText = '' !== $keysLabel ? htmlspecialchars($keysLabel, ENT_QUOTES, 'UTF-8') . ' 0' : '0';

        echo '<div id="kurocat-root" class="kurocat-root kurocat-' . $settings['position'] . '">'
            . '<canvas id="kurocat-canvas" width="' . (self::CANVAS_WIDTH * 2) . '" height="'
            . (self::CANVAS_HEIGHT * 2) . '" aria-hidden="true"></canvas>'
            . '<div id="kurocat-keys" class="' . $keysClass . '" aria-hidden="true">' . $keysText . '</div>'
            . '</div>' . "\n";
        // JSON.parse keeps ids such as __proto__ as own data properties, unlike an
        // object literal where a __proto__ key would create no own property.
        echo '<script>window.KuroCatConfig = JSON.parse(' . $jsonLiteral . ');</script>' . "\n";

        foreach (['spec.js', 'renderer.js', 'pet.js'] as $file) {
            $url = self::assetUrl('static/' . $file, $options, true);
            echo '<script src="' . htmlspecialchars($url, ENT_QUOTES, 'UTF-8') . '" defer></script>' . "\n";
        }
    }

    /**
     * 后台管理页（包括文章预览 iframe）不注入前台桌宠。
     */
    private static function shouldRender(): bool
    {
        return !(defined('__TYPECHO_ADMIN__') && __TYPECHO_ADMIN__);
    }

    /**
     * 读取全站插件设置。配置行不存在（未启用/被清理）时返回 null，避免 500。
     */
    private static function settings(): ?Config
    {
        try {
            return Options::alloc()->plugin(self::NAME);
        } catch (\Typecho\Plugin\Exception $e) {
            return null;
        }
    }

    /**
     * 组装插件资源 URL。pluginUrl 是“站点地址 + /usr/plugins”的字符串属性；
     * pluginUrl($path) 方法会直接 echo，不能当取值函数用。
     */
    private static function assetUrl(string $path, Options $options, bool $cacheBust = false): string
    {
        $url = Common::url(self::NAME . '/' . ltrim($path, '/'), $options->pluginUrl);

        return $cacheBust ? $url . '?v=' . rawurlencode(self::VERSION) : $url;
    }

    /**
     * 后台皮肤 id => 原始显示名（未转义），供 Select/Checkbox 分别组装。
     *
     * @param bool $validateContents 是否读取并校验 .kurocat 内容
     * @param array<string, string> $aliases 皮肤 id => 自定义名称
     * @return array<string, string>
     */
    private static function skinChoices(bool $validateContents = true, array $aliases = []): array
    {
        $choices = [];

        foreach (self::discoverSkins($validateContents) as $id => $skin) {
            $choices[$id] = isset($aliases[$id]) ? $aliases[$id] : $skin['label'];
        }

        return $choices ?: ['default' => _t('默认')];
    }

    /**
     * 后台下拉框的 id => 显示名。Select 的选项文字按 HTML 输出，这里必须转义。
     *
     * @param bool $validateContents 是否读取并校验 .kurocat 内容
     * @param array<string, string> $aliases 皮肤 id => 自定义名称
     * @return array<string, string>
     */
    private static function skinOptions(bool $validateContents = true, array $aliases = []): array
    {
        $options = [];

        foreach (self::skinChoices($validateContents, $aliases) as $id => $label) {
            $options[$id] = htmlspecialchars($label, ENT_QUOTES, 'UTF-8');
        }

        return $options;
    }

    /**
     * 可切换皮肤集合的 id => 名称 + 下方 id。Checkbox 的 label 会按 HTML 输出，
     * 名称和 id 都已转义；用 inline-flex 让 id 稳定显示在名称下面。
     *
     * @param bool $validateContents 是否读取并校验 .kurocat 内容
     * @param array<string, string> $aliases 皮肤 id => 自定义名称
     * @return array<string, string>
     */
    private static function switchSkinOptions(bool $validateContents = true, array $aliases = []): array
    {
        $options = [];

        foreach (self::skinChoices($validateContents, $aliases) as $id => $label) {
            $idText = htmlspecialchars((string) $id, ENT_QUOTES, 'UTF-8');
            $labelText = htmlspecialchars($label, ENT_QUOTES, 'UTF-8');
            $options[$id] = '<span class="kurocat-skin-choice" style="display:inline-flex;flex-direction:column;line-height:1.25;vertical-align:middle">'
                . '<span class="kurocat-skin-name">' . $labelText . '</span>'
                . '<span class="kurocat-skin-id" style="color:#8c8c8c;font-size:11px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace">'
                . $idText
                . '</span></span>';
        }

        return $options;
    }

    /**
     * 默认选中第一个可用皮肤。
     */
    private static function defaultSkin(): string
    {
        $skins = self::skinOptions();

        return (string) array_key_first($skins);
    }

    /**
     * 已保存皮肤不存在（例如对应文件被删除）时回退到第一个可用皮肤。
     * 前台只使用文件名索引，不读取 .kurocat 内容。
     */
    private static function resolveSkin(Config $config): string
    {
        $skins = self::discoverSkins(false);
        $skin = (string) ($config->skin ?? '');

        if (isset($skins[$skin])) {
            return $skin;
        }

        $first = array_key_first($skins);

        return null !== $first ? (string) $first : 'siamese';
    }

    /**
     * 表单校验之外的运行时兜底：把缩放比例夹到 0.5–2.0。
     */
    private static function resolveScale(Config $config, string $key = 'scale'): float
    {
        $scale = (float) ($config->{$key} ?? 1);

        return max(0.5, min(2.0, $scale));
    }

    /**
     * 眩晕阈值：1–10 秒，默认 3.6。
     */
    private static function resolveDizzyThreshold(Config $config): float
    {
        $seconds = (float) ($config->dizzy_threshold ?? 3.6);

        return max(1.0, min(10.0, $seconds));
    }

    /**
     * 按键计数前缀：默认 KEYS；留空表示只显示数字。
     */
    private static function keysLabel(Config $config): string
    {
        $label = trim((string) ($config->keys_label ?? 'KEYS'));

        return mb_substr($label, 0, 24, 'UTF-8');
    }

    /**
     * 解析 skin_names 文本：每行「皮肤id: 新名称」或「皮肤id=新名称」。
     * 空行、# 注释、空 id/名称忽略；名称最多 40 字。
     *
     * @return array<string, string>
     */
    private static function parseSkinNames(string $raw): array
    {
        $names = [];

        foreach (preg_split('/\R/u', $raw) ?: [] as $line) {
            $line = trim($line);
            if ('' === $line || '#' === $line[0]) {
                continue;
            }

            $colon = strpos($line, ':');
            $equals = strpos($line, '=');
            if (false === $colon || (false !== $equals && $equals < $colon)) {
                $colon = $equals;
            }
            if (false === $colon) {
                continue;
            }

            $id = trim(substr($line, 0, $colon));
            $name = trim(substr($line, $colon + 1));
            if ('' === $id || '' === $name) {
                continue;
            }

            $names[$id] = mb_substr($name, 0, 40, 'UTF-8');
        }

        return $names;
    }

    /**
     * 可切换皮肤集合：保存值缺失（旧版本升级）时默认全部；显式空数组表示不允许换猫/随机。
     *
     * @return array<int, string>
     */
    private static function switchSkinIds(Config $config): array
    {
        $available = array_map('strval', array_keys(self::discoverSkins(false)));
        $raw = $config->switch_skins ?? null;

        if (null === $raw) {
            return $available;
        }
        if (is_string($raw)) {
            $raw = [$raw];
        }
        if (!is_array($raw)) {
            return $available;
        }

        $ids = [];
        foreach ($raw as $id) {
            $id = (string) $id;
            if (in_array($id, $available, true) && !in_array($id, $ids, true)) {
                $ids[] = $id;
            }
        }

        return $ids;
    }

    /**
     * 内置默认消息模板，供后台"载入默认文案"按钮填充。
     * 与 static/pet.js 的 DEFAULT_MESSAGES 保持同步。
     */
    private static function defaultMessagesText(): string
    {
        return "# 每行一条，格式：类型: 文案；留空使用内置默认文案\n"
            . "welcome: 欢迎来到本站！\n"
            . "welcome: 喵~ 今天也要开心哦！\n"
            . "touch: 你在干什么？\n"
            . "touch: 再摸我就要收费啦！\n"
            . "touch: 喵呜~\n"
            . "skin: 现在是「{name}」哦~\n"
            . "skin: 「{name}」来啦~\n"
            . "referer: 欢迎来自「{host}」的朋友！\n"
            . "morning: 早上好！今天也要元气满满！\n"
            . "afternoon: 下午好！记得喝口水休息一下~\n"
            . "evening: 晚上好，欢迎回来！\n"
            . "night: 夜深了，早点休息哦~\n";
    }

    /**
     * 解析 messages 文本：每行「类型: 文案」或「类型=文案」。
     * 空行、# 注释、未知类型和无文案行忽略；同一类型可重复。
     *
     * @return array<string, array<int, string>>
     */
    private static function parseMessages(string $raw): array
    {
        $allowed = ['welcome', 'touch', 'skin', 'referer', 'morning', 'afternoon', 'evening', 'night'];
        $messages = [];

        foreach (preg_split('/\R/u', $raw) ?: [] as $line) {
            $line = trim($line);
            if ('' === $line || '#' === $line[0]) {
                continue;
            }

            $colon = strpos($line, ':');
            $equals = strpos($line, '=');
            if (false === $colon || (false !== $equals && $equals < $colon)) {
                $colon = $equals;
            }
            if (false === $colon) {
                continue;
            }

            $key = strtolower(trim(substr($line, 0, $colon)));
            $text = trim(substr($line, $colon + 1));
            if (!in_array($key, $allowed, true) || '' === $text) {
                continue;
            }

            $messages[$key][] = $text;
        }

        return $messages;
    }

    /**
     * 读取布尔开关，只接受 '1' 或 '0'。
     */
    private static function flag(Config $config, string $key, string $default): string
    {
        $value = (string) ($config->{$key} ?? $default);

        return '1' === $value ? '1' : '0';
    }

    /**
     * 目录投放的 .kurocat 皮肤 id => URL；official.json 中的内置皮肤不在这里。
     * 全部额外皮肤 URL 下发给前端，由前端按需加载当前/切换目标，不预取全部文件。
     *
     * @return array<string, string>
     */
    private static function extraSkinUrls(Options $options): array
    {
        $urls = [];

        foreach (self::discoverSkins(false) as $id => $skin) {
            if (null !== $skin['file']) {
                $urls[$id] = self::assetUrl('skins/' . rawurlencode(basename($skin['file'])), $options, true);
            }
        }

        return $urls;
    }

    /**
     * 扫描插件 skins/ 目录：official.json 为内置皮肤清单，*.kurocat 为目录投放皮肤。
     *
     * 前台只需要 id 与文件名，默认不读取 .kurocat 内容；后台设置页传入 true，
     * 才校验 formatVersion（1/2）、name 并读取显示名，避免每个页面请求解析大皮肤文件。
     *
     * @param bool $validateContents 是否读取并校验 .kurocat 内容
     * @return array<string, array{label: string, file: string|null}>
     */
    private static function discoverSkins(bool $validateContents = false): array
    {
        if ($validateContents && null !== self::$validatedSkins) {
            return self::$validatedSkins;
        }
        if (!$validateContents && null !== self::$skinIndex) {
            return self::$skinIndex;
        }

        $skins = [];
        $officialFile = __DIR__ . '/skins/official.json';

        if (is_file($officialFile) && filesize($officialFile) <= self::SKIN_MAX_BYTES) {
            $entries = json_decode((string) file_get_contents($officialFile), true);

            if (is_array($entries)) {
                foreach ($entries as $entry) {
                    if (!is_array($entry) || !isset($entry['id']) || !is_string($entry['id'])) {
                        continue;
                    }

                    $id = $entry['id'];
                    if (!preg_match('/^[A-Za-z0-9._-]+$/', $id)) {
                        continue;
                    }

                    $label = $id;
                    if (isset($entry['labelZh']) && is_string($entry['labelZh']) && '' !== trim($entry['labelZh'])) {
                        $label = trim($entry['labelZh']);
                    } elseif (isset($entry['labelEn']) && is_string($entry['labelEn']) && '' !== trim($entry['labelEn'])) {
                        $label = trim($entry['labelEn']);
                    }

                    $skins[$id] = ['label' => $label, 'file' => null];
                }
            }
        }

        foreach (glob(__DIR__ . '/skins/*.kurocat') ?: [] as $file) {
            if (!is_file($file) || filesize($file) > self::SKIN_MAX_BYTES) {
                continue;
            }

            $id = pathinfo($file, PATHINFO_FILENAME);
            if (
                '' === $id
                || '.' === $id
                || '..' === $id
                || preg_match('/[\/\\\\\x00-\x1F]/', $id)
            ) {
                continue;
            }

            if ($validateContents) {
                $data = json_decode((string) file_get_contents($file), true);
                if (
                    !is_array($data)
                    || !isset($data['formatVersion'])
                    || (!is_int($data['formatVersion']) && !is_float($data['formatVersion']))
                    || (1.0 !== (float) $data['formatVersion'] && 2.0 !== (float) $data['formatVersion'])
                    || !isset($data['name'])
                    || !is_string($data['name'])
                    || '' === trim($data['name'])
                ) {
                    continue;
                }

                $skins[$id] = ['label' => trim($data['name']), 'file' => $file];
            } else {
                $skins[$id] = ['label' => $id, 'file' => $file];
            }
        }

        if ($validateContents) {
            self::$validatedSkins = $skins;
        } else {
            self::$skinIndex = $skins;
        }

        return $skins;
    }
}
