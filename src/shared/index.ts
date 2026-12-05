/**
 * Common server-side utilities: application root and package.json, byte/duration/path formatting, and error formatting (browser code should import leaf modules directly)
 * 服务端通用工具：应用根目录与 package.json、字节/时长/路径格式化以及错误格式化（浏览器端代码应直接导入叶子模块）
 */
export { useHome, usePkg } from "./home";
export { parseByteSize, parseDurationSec, normalizePath, isUnder } from "./parse";
export { useException, errMessage, type HttpErrorCause } from "./error";
export { exampleFromSchema } from "./json-example";
export { log } from "./log";
