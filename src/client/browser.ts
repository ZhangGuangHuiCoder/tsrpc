/**
 * Browser entry: imports only leaf modules, avoiding barrels that would load env / fs
 * 浏览器入口：只导入叶子模块，避免会加载 env / fs 的 barrel 文件
 */
export { useClient } from "./index";
export type { ClientFetch, ClientRequestInit, ClientResponse, SseErrorEvent, SseMessageEvent, TokenStorage, UseClientOptions } from "./index";
export { useException } from "../shared/error";
