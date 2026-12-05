import { defineConfig, type DefaultTheme } from "vitepress";

type Page = [label: string, slug: string];
type Group = [label: string, pages: Page[]];
type Section = [title: string, dir: string, pages: (Page | Group)[]];

const repository = "https://github.com/ZhangGuangHuiCoder/tsrpc";

const base = process.env.DOCS_BASE ?? "/";

// Inline boot script: remember the language the visitor picked, and send a first-time
// Chinese visitor from "/" to "/zh/". The redirect only lands the page view on the
// target URL; SPA route views are reported by the theme router hook.
const bootScript = `
(function () {
  try {
    var b = ${JSON.stringify(base)};
    if (localStorage.getItem("tsrpc-locale")) return;
    var n = (navigator.language || "").toLowerCase();
    var p = location.pathname.replace(/index[.]html$/, "");
    if (p.charAt(p.length - 1) !== "/") p += "/";
    if (p !== b) return;
    if (n.indexOf("zh") === 0) {
      localStorage.setItem("tsrpc-locale", "zh");
      location.replace(b + "zh/");
    }
  } catch (e) {}
})();
`;

const sections: Section[] = [
  [
    "Guide",
    "guide",
    [
      [
        "Getting Started",
        [
          ["Quick Start", ""],
          ["Concepts", "concepts"],
        ],
      ],
      [
        "Basics",
        [
          ["Typed Client", "client"],
          ["Input Validation", "validation"],
          ["Context & Middleware", "context"],
          ["Error Handling", "errors"],
        ],
      ],
      [
        "Advanced",
        [
          ["SSE Streaming", "streaming"],
          ["Upload & Limits", "upload"],
        ],
      ],
      [
        "Engineering",
        [
          ["Scripts & Samples", "engineering"],
        ],
      ],
    ],
  ],
  [
    "Auth",
    "auth",
    [
      ["Overview", ""],
      ["JWT", "jwt"],
      ["Session", "session"],
    ],
  ],
  [
    "Components",
    "plugins",
    [
      ["Overview", ""],
      ["RBAC Permissions", "rbac"],
      ["Cron Jobs", "cron"],
      ["Database", "orm"],
      ["Static Assets", "static"],
      ["Cache", "cache"],
      ["API Docs (/oas)", "oas"],
      ["Custom Plugins", "custom"],
    ],
  ],
  [
    "Reference",
    "reference",
    [
      ["Overview", ""],
      ["bootstrap", "bootstrap"],
      ["Decorators", "decorators"],
      ["Lifecycle", "lifecycle"],
    ],
  ],
  [
    "Changelog",
    "changes",
    [
      ["Overview", ""],
      ["Authentication & Session", "auth-fastpath-and-session-anchor"],
      ["Request Body Limits", "body-limit-content-length"],
      ["Argument Encoding", "parse-args-contract"],
    ],
  ],
];

const zhSectionTitles: Record<string, string> = {
  Guide: "指南",
  Auth: "认证",
  Components: "组件",
  Reference: "参考",
  Changelog: "更新日志",
};

const zhPageLabels: Record<string, string> = {
  "Getting Started": "开始",
  Basics: "基础",
  Advanced: "进阶",
  Engineering: "工程",
  "Quick Start": "快速上手",
  Concepts: "核心概念",
  "Typed Client": "类型化客户端",
  "Input Validation": "参数校验",
  "Context & Middleware": "上下文与中间件",
  "Error Handling": "错误处理",
  "SSE Streaming": "SSE 流式推送",
  "Upload & Limits": "文件上传与限制",
  "Scripts & Samples": "脚本与示例",
  Overview: "概览",
  Session: "Session",
  JWT: "JWT",
  "RBAC Permissions": "RBAC 权限",
  "Cron Jobs": "定时任务",
  Database: "数据库",
  "Static Assets": "静态资源",
  Cache: "缓存",
  "API Docs (/oas)": "接口文档站（/oas）",
  "Custom Plugins": "自定义插件",
  Lifecycle: "生命周期",
  bootstrap: "bootstrap",
  Decorators: "装饰器",
  "Authentication & Session": "认证与 Session 行为",
  "Request Body Limits": "请求体大小限制",
  "Argument Encoding": "入参编码规则",
};

function sectionPath(prefix: string, dir: string): string {
  return `${prefix}${dir}/`;
}

function sidebarItems(prefix: string, locale: "en" | "zh", pages: (Page | Group)[]): DefaultTheme.SidebarItem[] {
  return pages.map(([label, target]) => {
    const text = locale === "zh" ? (zhPageLabels[label] ?? label) : label;
    if (typeof target === "string") {
      return { text, link: `${prefix}${target}` };
    }
    return { text, collapsed: false, items: sidebarItems(prefix, locale, target) };
  });
}

// VitePress scopes the sidebar to the section being read; one map covers both locales.
function sidebar(prefix: string, locale: "en" | "zh"): DefaultTheme.SidebarMulti {
  const map: DefaultTheme.SidebarMulti = {};
  for (const [title, dir, pages] of sections) {
    const path = sectionPath(prefix, dir);
    map[path] = [
      {
        text: locale === "zh" ? (zhSectionTitles[title] ?? title) : title,
        collapsed: false,
        items: sidebarItems(path, locale, pages),
      },
    ];
  }
  return map;
}

// The nav is a flat array, so every locale provides its own.
function nav(prefix: string, locale: "en" | "zh") {
  return sections.map(([title, dir]) => {
    const path = sectionPath(prefix, dir);
    return {
      text: locale === "zh" ? (zhSectionTitles[title] ?? title) : title,
      link: path,
      activeMatch: `^${path}`,
    };
  });
}

export default defineConfig({
  lang: "en-US",
  title: "@ofis/tsrpc",
  description: "Decorator-driven, type-safe RPC: Zod validation, JWT and Session auth, SSE streaming, and batteries-included plugins.",
  base,
  cleanUrls: true,
  head: [
    ["link", { rel: "icon", type: "image/svg+xml", href: `${base}logo.svg` }],
    ["script", {}, bootScript],
  ],
  markdown: {
    lineNumbers: true,
    container: {
      tipLabel: "Tip",
      warningLabel: "Warning",
      dangerLabel: "Danger",
      infoLabel: "Note",
      detailsLabel: "Details",
    },
  },
  themeConfig: {
    logo: { src: `${base}logo.svg`, alt: "@ofis/tsrpc logo" },
    // Sidebar keys are path prefixes, so one map covers both locales.
    sidebar: {
      ...sidebar("/", "en"),
      ...sidebar("/zh/", "zh"),
    },
    // English defaults; zh overrides via locales.zh.themeConfig.
    outline: { level: [2, 3], label: "On this page" },
    docFooter: { prev: "Previous page", next: "Next page" },
    lastUpdated: { text: "Last updated" },
    sidebarMenuLabel: "Menu",
    returnToTopLabel: "Return to top",
    darkModeSwitchLabel: "Appearance",
    lightModeSwitchTitle: "Switch to light theme",
    darkModeSwitchTitle: "Switch to dark theme",
    skipToContentLabel: "Skip to content",
    langMenuLabel: "Change language",
    externalLinkIcon: true,
    socialLinks: [{ icon: "github", link: repository, ariaLabel: "GitHub" }],
    editLink: {
      pattern: `${repository}/edit/main/docs/:path`,
      text: "Edit this page on GitHub",
    },
    notFound: {
      title: "PAGE NOT FOUND",
      quote: "The page you are looking for does not exist.",
      linkText: "Take me home",
      linkLabel: "go to home",
    },
    footer: { copyright: "Licensed under the Apache License 2.0. Copyright © 2026 @ofis/tsrpc" },
    search: {
      provider: "local",
      options: {
        locales: {
          zh: {
            translations: {
              button: { buttonText: "搜索文档", buttonAriaLabel: "搜索文档" },
              modal: {
                displayDetails: "显示详细列表",
                resetButtonTitle: "重置搜索",
                backButtonTitle: "关闭搜索",
                noResultsText: "没有找到结果",
                footer: { selectText: "选择", navigateText: "切换", closeText: "关闭" },
              },
            },
          },
        },
      },
    },
  },
  locales: {
    root: {
      label: "English",
      lang: "en-US",
      title: "@ofis/tsrpc",
      description: "Decorator-driven, type-safe RPC: Zod validation, JWT and Session auth, SSE streaming, and batteries-included plugins.",
      themeConfig: {
        nav: nav("/", "en"),
      },
    },
    zh: {
      label: "简体中文",
      lang: "zh-CN",
      link: "/zh/",
      title: "@ofis/tsrpc",
      description: "装饰器驱动、类型安全的 RPC：Zod 校验、JWT 与 Session 认证、SSE 流式推送，以及开箱即用的插件。",
      themeConfig: {
        nav: nav("/zh/", "zh"),
        outline: { level: [2, 3], label: "本页导航" },
        docFooter: { prev: "上一页", next: "下一页" },
        lastUpdated: { text: "最后更新" },
        sidebarMenuLabel: "目录",
        returnToTopLabel: "返回顶部",
        darkModeSwitchLabel: "切换主题",
        lightModeSwitchTitle: "切换到浅色模式",
        darkModeSwitchTitle: "切换到深色模式",
        skipToContentLabel: "跳到正文",
        langMenuLabel: "切换语言",
        editLink: {
          pattern: `${repository}/edit/main/docs/:path`,
          text: "在 GitHub 上编辑此页",
        },
        notFound: {
          title: "页面不存在",
          quote: "你访问的页面不存在。",
          linkText: "返回首页",
          linkLabel: "返回首页",
        },
      },
    },
  },
});
