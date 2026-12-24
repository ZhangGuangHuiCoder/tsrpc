import type { Theme } from "vitepress";
import DefaultTheme from "vitepress/theme";
import "./custom.css";

// The default theme is extended so the homepage polish in custom.css applies to
// both locales; the locale choice itself is handled by the inline boot script.
export default {
  extends: DefaultTheme,
} satisfies Theme;
