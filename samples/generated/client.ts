// Generated from schema.orm. Do not edit or format.
import { internalCreateClient } from "@ofis/tsorm";
import type { Schema, ClientOptions, FieldUpdate, DecimalUpdate, Where, JsonInput, Invalid } from "@ofis/tsorm";
export type RbacRow = {
  "id": number;
  "domain": string;
  "type": string;
  "v0": string;
  "v1": string;
  "v2": string;
  "level": number;
  "when": string;
  "desc": string | null;
};
export type RbacCreate = { "domain": string; "type": string; "v0": string; "v1": string; "v2": string; "level": number; "when": string; "desc"?: string | null; "id"?: never };
export type RbacScalarUpdate = { "domain"?: FieldUpdate<string>; "type"?: FieldUpdate<string>; "v0"?: FieldUpdate<string>; "v1"?: FieldUpdate<string>; "v2"?: FieldUpdate<string>; "level"?: FieldUpdate<number>; "when"?: FieldUpdate<string>; "desc"?: FieldUpdate<string | null> };
export type RbacUpdate = RbacScalarUpdate;
export type RbacScalarCreate = { "id"?: never; "domain": string; "type": string; "v0": string; "v1": string; "v2": string; "level": number; "when": string; "desc"?: string | null };
export type RbacUnique = { "id": number } | { "domain": string; "type": string; "v0": string; "v1": string; "v2": string; "level": number; "when": string };
export type UserRow = {
  "id": number;
  "bizId": string;
  "name": string | null;
};
export type UserCreate = { "bizId": string; "name"?: string | null; "id"?: never };
export type UserScalarUpdate = { "bizId"?: FieldUpdate<string>; "name"?: FieldUpdate<string | null> };
export type UserUpdate = UserScalarUpdate;
export type UserScalarCreate = { "id"?: never; "bizId": string; "name"?: string | null };
export type UserUnique = { "id": number } | { "bizId": string };
export type TaskRow = {
  "id": number;
  "title": string;
  "groupId": string | null;
  "creatorId": number | null;
  "createdAt": Date;
};
export type TaskCreate = { "title": string; "groupId"?: string | null; "creatorId"?: number | null; "createdAt"?: Date; "id"?: never };
export type TaskScalarUpdate = { "title"?: FieldUpdate<string>; "groupId"?: FieldUpdate<string | null>; "creatorId"?: FieldUpdate<number | null>; "createdAt"?: FieldUpdate<Date> };
export type TaskUpdate = TaskScalarUpdate;
export type TaskScalarCreate = { "id"?: never; "title": string; "groupId"?: string | null; "creatorId"?: number | null; "createdAt"?: Date };
export type TaskUnique = { "id": number };
type AtLeastOne<T> = {[K in keyof T]:Required<Pick<T,K>> & Partial<Omit<T,K>>}[keyof T];
type OneOf<T> = {[K in keyof T]:{[P in K]:T[P]} & {[P in Exclude<keyof T,K>]?:never}}[keyof T];
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
export type Models = {
"Rbac": { row: RbacRow; create: RbacCreate; update: RbacUpdate; dateFields:never; bigintFields:never; decimalFields:never; jsonFields:never; scalarCreate:RbacScalarCreate; scalarUpdate:RbacScalarUpdate; unique: RbacUnique; relations: {  } };
"User": { row: UserRow; create: UserCreate; update: UserUpdate; dateFields:never; bigintFields:never; decimalFields:never; jsonFields:never; scalarCreate:UserScalarCreate; scalarUpdate:UserScalarUpdate; unique: UserUnique; relations: {  } };
"Task": { row: TaskRow; create: TaskCreate; update: TaskUpdate; dateFields:"createdAt"; bigintFields:never; decimalFields:never; jsonFields:never; scalarCreate:TaskScalarCreate; scalarUpdate:TaskScalarUpdate; unique: TaskUnique; relations: {  } };
};
export const schema: Schema = {"version":1,"tables":{"Rbac":{"name":"Rbac","columns":{"id":{"name":"id","type":"int","nullable":false,"primary":true,"auto":true,"unique":false},"domain":{"name":"domain","type":"string","nullable":false,"primary":false,"auto":false,"unique":false,"maxLength":32,"comment":"Tenant isolation; an empty string means global"},"type":{"name":"type","type":"string","nullable":false,"primary":false,"auto":false,"unique":false,"maxLength":16,"comment":"group | member | parent | grant"},"v0":{"name":"v0","type":"string","nullable":false,"primary":false,"auto":false,"unique":false,"maxLength":64,"comment":"Meaning depends on type: groupId / userId / child group / groupId"},"v1":{"name":"v1","type":"string","nullable":false,"primary":false,"auto":false,"unique":false,"maxLength":64,"comment":"Parent group / groupId / parent group / action"},"v2":{"name":"v2","type":"string","nullable":false,"primary":false,"auto":false,"unique":false,"maxLength":128,"comment":"Group name / '' / '' / ''"},"level":{"name":"level","type":"int","nullable":false,"primary":false,"auto":false,"unique":false,"comment":"Group hierarchy level (1-12) or grant data scope (0-12)"},"when":{"name":"when","type":"string","nullable":false,"primary":false,"auto":false,"unique":false,"maxLength":256,"comment":"when expression of a grant row; '' for the other types"},"desc":{"name":"desc","type":"string","nullable":true,"primary":false,"auto":false,"unique":false,"maxLength":256,"default":null}},"relations":{},"primary":"id","unique":[["domain","type","v0","v1","v2","level","when"]],"indexes":[["domain","type","v0"],["domain","type","v1"]],"comment":"tsorm schema — `bun run example` syncs the table structure and regenerates generated/client.ts\nSee https://tsorm.js.org/\n====== RBAC single table (aligned with rbac/service.ts) ======\nFour row types share this one table, distinguished by the type column: group / member / parent / grant.\nField lengths are capped by the MySQL utf8mb4 single-row index limit of 3072 bytes."},"User":{"name":"User","columns":{"id":{"name":"id","type":"int","nullable":false,"primary":true,"auto":true,"unique":false},"bizId":{"name":"bizId","type":"string","nullable":false,"primary":false,"auto":false,"unique":true,"maxLength":64,"comment":"Business id (JWT claims.sub), kept separate from db.id"},"name":{"name":"name","type":"string","nullable":true,"primary":false,"auto":false,"unique":false,"maxLength":128,"default":null}},"relations":{},"primary":"id","unique":[],"indexes":[],"comment":"====== User table ======"},"Task":{"name":"Task","columns":{"id":{"name":"id","type":"int","nullable":false,"primary":true,"auto":true,"unique":false},"title":{"name":"title","type":"string","nullable":false,"primary":false,"auto":false,"unique":false,"maxLength":256},"groupId":{"name":"groupId","type":"string","nullable":true,"primary":false,"auto":false,"unique":false,"maxLength":64,"comment":"Owning group (compared when the data scope is level 2~12)","default":null},"creatorId":{"name":"creatorId","type":"int","nullable":true,"primary":false,"auto":false,"unique":false,"comment":"Creator's db.id (compared when the data scope is level 0, self only)","default":null},"createdAt":{"name":"createdAt","type":"datetime","nullable":false,"primary":false,"auto":false,"unique":false,"default":{"fn":"now"}}},"relations":{},"primary":"id","unique":[],"indexes":[],"comment":"====== Sample business table ======"}}};
export const createClient = (options: ClientOptions) => {
  return internalCreateClient<Models>(schema, options);
};
export default createClient;

declare global {
  interface TsrpcOrmClient {
    client: import("@ofis/tsorm").Client<Models>;
  }
}
