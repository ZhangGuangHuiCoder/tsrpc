/**
 * Minimal permission service: three core relations
 *   1. A user belongs to a group (many-to-many, a member row)
 *   2. A group has which actions on which resources (a grant, a grant row)
 *   3. It also marks a data scope level (each grant has its own level, stored in the grant row's level column)
 *
 * Two rules of thumb:
 * - Functional permissions are inherited (look upward for grants on ancestor groups; a parent group's grant passes to members of child groups)
 * - Data scope is determined by the grant's level (each grant row's level independently determines the data scope)
 *
 * Data follows groups: business tables only record groupId (owning group) and creatorId (creator); the User table needs no changes at all.
 *
 * Four single-table row kinds (model `Rbac`):
 * - `group` group directory: v0=groupId, v1='', v2=group name, level=group level (1-12), desc=''
 * - `member` user joining a group: v0=userId, v1=groupId, v2='', level=0, desc=''
 * - `parent` group nesting: v0=child group, v1=parent group, v2='', level=0, desc=''
 * - `grant` grant: v0=groupId, v1=action ('tx:read'), v2='', level=data scope level, when=condition expression (plain text)
 *
 * Data scope level semantics:
 *   level=1  full access (all data)
 *   level=2~12  can see data of all groups with group.level >= that value
 *   level=0  own data (creatorId = userId)
 *
 * Multi-tenant switches via `domain(id)` to a new view limited to that domain; read failures are fail-closed, and write validation failures throw 400 / 404.
 *
 * 极简权限服务：三条核心关系
 *   1. 用户属于某个组（多对多，一条 member 行）
 *   2. 组在哪些资源上拥有哪些动作（一条授权，即 grant 行）
 *   3. 授权同时标记数据范围级别（每条授权有自己的级别，存放在 grant 行的 level 列）
 *
 * 两条经验法则：
 * - 功能权限是继承的（向上查找祖先组上的授权；父组的授权传递给子组成员）
 * - 数据范围由授权的级别决定（每条 grant 行的级别各自独立决定数据范围）
 *
 * 数据跟随组：业务表只需记录 groupId（所属组）和 creatorId（创建者）；User 表完全不需要改动。
 *
 * 单表中的四种行类型（模型 `Rbac`）：
 * - `group` 组目录：v0=groupId, v1='', v2=组名, level=组级别 (1-12), desc=''
 * - `member` 用户加入组：v0=userId, v1=groupId, v2='', level=0, desc=''
 * - `parent` 组嵌套：v0=子组, v1=父组, v2='', level=0, desc=''
 * - `grant` 授权：v0=groupId, v1=动作 ('tx:read'), v2='', level=数据范围级别, when=条件表达式（纯文本）
 *
 * 数据范围级别语义：
 *   level=1  完全访问（全部数据）
 *   level=2~12  可查看所有 group.level >= 该值的组的数据
 *   level=0  自己的数据 (creatorId = userId)
 *
 * 多租户通过 `domain(id)` 切换到限定于该 domain 的新视图；读取失败按 fail-closed 处理，写入校验失败抛出 400 / 404。
 */
import { errMessage, useException, log } from "../../shared";
import type { DbClient } from "../orm";
import { evaluateCondition, MAX_CONDITION_LENGTH } from "./condition";

/**
 * The user object in a when expression's context: a row of the User table, with id as the primary key and arbitrary other fields
 * when 表达式上下文中的用户对象：User 表的一行，以 id 为主键，其他字段任意
 */
export interface RbacUser {
  id: string | number;
  [key: string]: any;
}

/**
 * Group (a `group` directory row): a functional permission group and a level node
 * 组（一条 `group` 目录行）：既是功能权限组，也是层级节点
 */
export interface Group {
  id: string;
  /**
   * Level 1-12; a smaller number means a higher position
   * 级别 1-12；数字越小位置越高
   */
  level: number;
  /**
   * Group name
   * 组名
   */
  name?: string;
}

/**
 * A grant (a `grant` row): group × resource:action + data scope level + optional when condition
 * 一条授权（一条 `grant` 行）：组 × resource:action + 数据范围级别 + 可选的 when 条件
 */
export interface Grant {
  groupId: string;
  /**
   * resource:action, e.g. 'tx:read', 'post:list'
   * resource:action，例如 'tx:read'、'post:list'
   */
  action: string;
  /**
   * Data scope level: 1=full access (all data), 2~12=data of groups whose level ≥ this value, 0=own data
   * 数据范围级别：1=完全访问（全部数据），2~12=级别 ≥ 该值的组的数据，0=自己的数据
   */
  level: number;
  when?: string;
}

// Single-table row contract: v0 / v1 / v2 / desc must always hold non-empty strings (the unique key includes v2, and NULL values compare unequal in unique indexes on both PostgreSQL and MySQL — letting deduplication fail)
// 单表行约定：v0 / v1 / v2 / desc 必须始终保存非空字符串（唯一键包含 v2，而在 PostgreSQL 和 MySQL 的唯一索引中 NULL 值比较为不等——会让去重失效）
const TYPE_GROUP = "group";
const TYPE_MEMBER = "member";
const TYPE_PARENT = "parent";
const TYPE_GRANT = "grant";

/**
 * Valid level range
 * 合法的级别范围
 */
const MIN_LEVEL = 0;
const MAX_LEVEL = 12;

/**
 * Minimum group level (valid group level range is 1-12; a grant level may be 0 for own data)
 * 最小组级别（合法的组级别范围是 1-12；授权级别可以为 0 表示自己的数据）
 */
const MIN_GROUP_LEVEL = 1;

type Row = {
  id: number;
  domain: string;
  type: string;
  v0: string;
  v1: string;
  v2: string;
  level: number;
  when: string;
  desc: string | null;
};
type CondValue = string | number | { in: (string | number)[] };
type Cond = {
  v0?: CondValue;
  v1?: CondValue;
  v2?: CondValue;
  level?: number | { gte: number };
  when?: CondValue;
  desc?: CondValue;
  id?: number | { not: number };
};
type Where = Cond & { domain: string; type: string };
type NewRow = {
  type: string;
  v0: string;
  v1: string;
  v2: string;
  level: number;
  when: string;
  desc: string;
};
type Patch = Pick<NewRow, "v2">;

/**
 * Shape of the `rbac` single-table delegate used here
 * 这里使用的 `rbac` 单表委托对象的结构
 */
interface RbacTable {
  findFirst(args: { where: Where; orderBy?: { id: "asc" } }): Promise<Row | null>;
  findMany(args: { where: Where }): Promise<Row[]>;
  create(args: { data: NewRow & { domain: string } }): Promise<unknown>;
  update(args: { where: { id: number }; data: Patch }): Promise<unknown>;
  deleteMany(args: { where: Where }): Promise<{ count: number }>;
}

/**
 * Union of all grants that matched this user and action.
 * 匹配该用户与该动作的所有授权的并集。
 */
type Scope = { own: boolean; minLevel: number | null };

/**
 * Create the permission service. An action uses a `resource:action` string, e.g. `tx:read`.
 *
 * 创建权限服务。动作使用 `resource:action` 字符串，例如 `tx:read`。
 *
 * @example
 * ```ts
 * const rbac = useRbac(Db, 'user');
 * await rbac.addGroup('editor', 3, 'Editor');
 * // level=3  →  groups with group.level ≥ 3; level=0 = self; level=1 = full access
 * await rbac.grant('editor', 'tx:read', 3);
 * await rbac.grant('editor', 'post:read', 0, 'user.score > 100');
 * ```
 */
export function useRbac(db: DbClient, userModel: string, options?: { domain?: string }): RbacService {
  return new RbacService(db, userModel, options?.domain ?? "");
}

export class RbacService {
  readonly #db: DbClient;
  readonly #userModel: string;
  readonly #domain: string;

  constructor(db: DbClient, userModel: string, domain: string = "") {
    this.#db = db;
    this.#userModel = userModel;
    this.#domain = domain;
  }

  /**
   * Switch to the view scoped to the given domain
   * 切换到限定于给定 domain 的视图
   */
  domain(domain: string): RbacService {
    return new RbacService(this.#db, this.#userModel, domain);
  }

  // ── Groups ──────────────────────────────────────────────────────────────────
  // ── 分组 ──────────────────────────────────────────────────────────────────
  /**
   * All groups; return an empty array on a read failure
   * 所有组；读取失败时返回空数组
   */
  groups(): Promise<Group[]> {
    return this.#guard("groups", [], async () => (await this.#rows(TYPE_GROUP)).map(toGroup));
  }

  /**
   * Get a group by id; return null if absent or on a read failure
   * 按 id 获取组；不存在或读取失败时返回 null
   */
  group(id: string): Promise<Group | null> {
    return this.#guard("group", null, async () => {
      const row = await this.#first(TYPE_GROUP, { v0: id });
      return row ? toGroup(row) : null;
    });
  }

  /**
   * Add / update a group (idempotent upsert). level is required and is written directly to the level column.
   * For an existing group, level is immutable (only name can change).
   *
   * 添加 / 更新一个组（幂等的 upsert）。level 必填，直接写入 level 列。
   * 对已存在的组，level 不可变（只能改 name）。
   */
  async addGroup(id: string, level: number, name?: string): Promise<void> {
    requireValue(id, "groupId");
    requireGroupLevel(level);
    const groupName = name ?? "";
    await this.#atomic(async (tx) => {
      const row = await tx.#first(TYPE_GROUP, { v0: id });
      if (row) {
        if (row.v2 !== groupName)
          await tx.#table.update({
            where: { id: row.id },
            data: { v2: groupName },
          });
        return; // level is immutable
        // level 不可变
      }
      await tx.#insert({
        type: TYPE_GROUP,
        v0: id,
        v1: "",
        v2: groupName,
        level,
        when: "",
        desc: "",
      });
    });
  }

  /**
   * Delete a group and clean up its member / parent / grant rows; return false if the group does not exist
   * 删除一个组，并清理其 member / parent / grant 行；组不存在时返回 false
   */
  deleteGroup(id: string): Promise<boolean> {
    return this.#atomic(async (tx) => {
      const existed = !!(await tx.#first(TYPE_GROUP, { v0: id }));
      await tx.#remove(TYPE_MEMBER, { v1: id });
      await tx.#remove(TYPE_PARENT, { v0: id });
      await tx.#remove(TYPE_PARENT, { v1: id });
      await tx.#remove(TYPE_GRANT, { v0: id });
      await tx.#remove(TYPE_GROUP, { v0: id });
      return existed;
    });
  }

  // ── Group nesting (functional permissions inherit downward from parent groups) ──
  // ── 组嵌套（功能权限从父组向下继承） ──
  /**
   * List of direct parent group ids; return an empty array on a read failure
   * 直接父组 id 列表；读取失败时返回空数组
   */
  parents(groupId: string): Promise<string[]> {
    return this.#guard("parents", [], async () => (await this.#rows(TYPE_PARENT, { v0: groupId })).map((row) => row.v1));
  }

  /**
   * Let a child group inherit a parent group's functional permissions. A missing parent/child throws 404, self-nesting or a cycle throws 400, and a duplicate returns false
   * 让子组继承父组的功能权限。父/子组缺失抛出 404，自嵌套或成环抛出 400，重复绑定返回 false
   */
  async addParent(groupId: string, parentGroupId: string): Promise<boolean> {
    if (groupId === parentGroupId)
      useException(`Group ${groupId} cannot be its own parent`, {
        status: 400,
      });
    return await this.#atomic(async (tx) => {
      await tx.#requireGroup(groupId);
      await tx.#requireGroup(parentGroupId);
      if (await tx.#first(TYPE_PARENT, { v0: groupId, v1: parentGroupId })) return false;
      if (effectiveGroups([parentGroupId], await tx.#parentMap()).includes(groupId)) {
        useException(`Group ${groupId} cannot inherit from ${parentGroupId}: cycle`, { status: 400 });
      }
      await tx.#insert({
        type: TYPE_PARENT,
        v0: groupId,
        v1: parentGroupId,
        v2: "",
        level: 0,
        when: "",
        desc: "",
      });
      return true;
    });
  }

  /**
   * Remove an inheritance; return false if it was not bound
   * 移除一条继承关系；未绑定时返回 false
   */
  deleteParent(groupId: string, parentGroupId: string): Promise<boolean> {
    return this.#atomic((tx) => tx.#remove(TYPE_PARENT, { v0: groupId, v1: parentGroupId }));
  }

  // ── Membership ────────────────────────────────────────────────────────────
  // ── 成员 ────────────────────────────────────────────────────────────
  /**
   * Ids of direct members of a group (stored as strings); return an empty array on a read failure
   * 某组直接成员的 id（以字符串存储）；读取失败时返回空数组
   */
  members(groupId: string): Promise<string[]> {
    return this.#guard("members", [], async () => (await this.#rows(TYPE_MEMBER, { v1: groupId })).map((row) => row.v0));
  }

  /**
   * Add a user to a group; throws 404 if the group does not exist, returns false if already a member
   * 把用户加入组；组不存在时抛出 404，已经是成员时返回 false
   */
  join(userId: string | number, groupId: string): Promise<boolean> {
    const v0 = String(userId);
    return this.#atomic(async (tx) => {
      await tx.#requireGroup(groupId);
      if (await tx.#first(TYPE_MEMBER, { v0, v1: groupId })) return false;
      await tx.#insert({
        type: TYPE_MEMBER,
        v0,
        v1: groupId,
        v2: "",
        level: 0,
        when: "",
        desc: "",
      });
      return true;
    });
  }

  /**
   * Remove a user from a group; return false if not a member
   * 把用户移出组；不是成员时返回 false
   */
  leave(userId: string | number, groupId: string): Promise<boolean> {
    return this.#atomic((tx) => tx.#remove(TYPE_MEMBER, { v0: String(userId), v1: groupId }));
  }

  /**
   * Remove a user from all groups; return false if they were not in any group
   * 把用户移出所有组；不属于任何组时返回 false
   */
  leaveAll(userId: string | number): Promise<boolean> {
    return this.#atomic((tx) => tx.#remove(TYPE_MEMBER, { v0: String(userId) }));
  }

  /**
   * Effective groups of a user (direct groups + all ancestor groups); effective defaults to true
   * 用户的有效组（直接组 + 所有祖先组）；effective 默认为 true
   */
  groupsOf(userId: string | number, opts?: { effective?: boolean }): Promise<string[]> {
    return this.#guard("groupsOf", [], () => (opts?.effective === false ? this.#directGroupsOf(userId) : this.#effectiveGroupsOf(userId)));
  }

  // ── Grants ─────────────────────────────────────────────────────────────
  // ── 授权 ─────────────────────────────────────────────────────────────
  /**
   * Grant a permission. Four positional arguments: group, action, level, and when (optional).
   *
   * level semantics:
   * - 1 = full access (all data)
   * - 2~12 = can see data of all groups with group.level >= level
   * - 0 = own data (creatorId = userId)
   *
   * 授予一项权限。四个位置参数：组、动作、级别和 when（可选）。
   *
   * level 语义：
   * - 1 = 完全访问（全部数据）
   * - 2~12 = 可查看所有 group.level >= level 的组的数据
   * - 0 = 自己的数据 (creatorId = userId)
   */
  async grant(groupId: string, action: string, level: number, when?: string): Promise<boolean> {
    requireValue(action, "action");
    requireScopeLevel(level);
    const whenStr = normalizeWhen(when);
    return await this.#atomic(async (tx) => {
      await tx.#requireGroup(groupId);
      if (
        await tx.#first(TYPE_GRANT, {
          v0: groupId,
          v1: action,
          v2: "",
          level,
          when: whenStr,
        })
      )
        return false;
      await tx.#insert({
        type: TYPE_GRANT,
        v0: groupId,
        v1: action,
        v2: "",
        level,
        when: whenStr,
        desc: "",
      });
      return true;
    });
  }

  /**
   * Revoke a permission. Without level/when, revoke all grants for the action; with them, revoke exactly one.
   * 撤销一项权限。不带 level/when 时撤销该动作的所有授权；带上时恰好撤销一条。
   */
  async revoke(groupId: string, action: string, level?: number, when?: string): Promise<boolean> {
    requireValue(action, "action");
    const cond: Cond = { v0: groupId, v1: action, v2: "" };
    if (level !== undefined) cond.level = level;
    if (when !== undefined) cond.when = normalizeWhen(when);
    return await this.#atomic((tx) => tx.#remove(TYPE_GRANT, cond));
  }

  /**
   * List grants (when is not evaluated); effective defaults to true, including ancestor groups
   * 列出授权（不计算 when）；effective 默认为 true，包含祖先组
   */
  grantsOf(groupId: string, opts?: { effective?: boolean }): Promise<Grant[]> {
    return this.#guard("grantsOf", [], async () => {
      const ids = opts?.effective === false ? [groupId] : effectiveGroups([groupId], await this.#parentMap());
      return (await this.#grantRows(ids)).map(toGrant);
    });
  }

  /**
   * List a user's effective grants (when is not evaluated); effective defaults to true
   * 列出用户的有效授权（不计算 when）；effective 默认为 true
   */
  permissions(userId: string | number, opts?: { effective?: boolean }): Promise<Grant[]> {
    return this.#guard("permissions", [], async () => {
      const ids = opts?.effective === false ? await this.#directGroupsOf(userId) : await this.#effectiveGroupsOf(userId);
      return (await this.#grantRows(ids)).map(toGrant);
    });
  }

  // ── Check / Query / Assert ──────────────────────────────────────────────────
  // ── 检查、查询与断言 ──────────────────────────────────────────────────
  /**
   * Whether a user has an action: at least one grant under their effective groups with a satisfied when condition
   * 用户是否拥有某动作：其有效组下至少存在一条 when 条件被满足的授权
   */
  can(userId: string | number, action: string, ctx?: Record<string, any>): Promise<boolean> {
    return this.#guard("can", false, async () => {
      const { own, minLevel } = await this.#resolve(userId, action, ctx);
      return own || minLevel !== null;
    });
  }

  /**
   * Query-level data scope: `{}` means no filtering, `{OR:[...]}` is a scope, `{OR:[]}` means zero rows.
   *
   * level=1 → `{}` (full access)
   * level=2~12 → `{ groupId: { in: [all groups with group.level >= that value] } }`
   * level=0 → `{ creatorId: userId }` (own data)
   *
   * 查询级别的数据范围：`{}` 表示不过滤，`{OR:[...]}` 表示一个范围，`{OR:[]}` 表示零行。
   *
   * level=1 → `{}`（完全访问）
   * level=2~12 → `{ groupId: { in: [group.level >= 该值的所有组] } }`
   * level=0 → `{ creatorId: userId }`（自己的数据）
   */
  where(userId: string | number, action: string, ctx?: Record<string, any>): Promise<Record<string, unknown>> {
    return this.#guard(
      "where",
      { OR: [] },
      async () => {
        const { own, minLevel } = await this.#resolve(userId, action, ctx);
        if (minLevel === 1) return {};
        const branches: Record<string, unknown>[] = [];
        if (own) branches.push({ creatorId: userId });
        if (minLevel !== null) {
          const groups = await this.#rows(TYPE_GROUP, {
            level: { gte: minLevel },
          });
          if (groups.length) branches.push({ groupId: { in: groups.map((group) => group.v0) } });
        }
        return { OR: branches };
      },
      "treating as no visible rows",
    );
  }

  /**
   * Pure function: safely AND-combine a scope condition with a business condition; never shallow-merge (a business OR would override the scope OR)
   * 纯函数：安全地把范围条件与业务条件用 AND 组合；绝不做浅合并（业务的 OR 会覆盖范围的 OR）
   */
  mergeWhere(scopeWhere: Record<string, unknown>, businessWhere?: Record<string, unknown>): Record<string, unknown> {
    if (businessWhere === undefined) return scopeWhere;
    if (Object.keys(scopeWhere).length === 0) return businessWhere;
    return { AND: [scopeWhere, businessWhere] };
  }

  /**
   * Row-level assertion: require a grant with a satisfied when condition whose data scope covers the row, otherwise throw 403
   * 行级断言：要求存在一条 when 条件被满足、且数据范围覆盖该行的授权，否则抛出 403
   */
  async assert(userId: string | number, action: string, row: unknown, ctx?: Record<string, any>): Promise<void> {
    const covered = await this.#guard("assert", false, () => this.#covers(userId, action, row, ctx), "treating as out of scope");
    if (!covered) useException("Out of data scope", { status: 403 });
  }

  // ── Transactions and storage ──────────────────────────────────────────────
  // ── 事务与存储 ──────────────────────────────────────────────
  /**
   * Wrap multi-step writes in $transaction; a client without transaction support executes them one by one as-is
   * 把多步写入包进 $transaction；不支持事务的客户端则逐条原样执行
   */
  #atomic<T>(run: (tx: RbacService) => Promise<T>): Promise<T> {
    const db = this.#db as {
      $transaction?: <R>(fn: (client: object) => Promise<R>) => Promise<R>;
    };
    if (typeof db.$transaction !== "function") return run(this);
    return db.$transaction((client) => run(new RbacService(client as DbClient, this.#userModel, this.#domain)));
  }

  /**
   * The rbac single table; give a clear reason when the model is absent from the schema
   * rbac 单表；schema 中缺少该模型时给出明确原因
   */
  get #table(): RbacTable {
    return (this.#db as { rbac?: RbacTable }).rbac ?? useException(`Model 'rbac' not found; add Rbac model to schema`);
  }

  #where(type: string, cond: Cond = {}): Where {
    return { domain: this.#domain, type, ...cond };
  }

  #first(type: string, cond: Cond): Promise<Row | null> {
    return this.#table.findFirst({ where: this.#where(type, cond) });
  }

  #rows(type: string, cond?: Cond): Promise<Row[]> {
    return this.#table.findMany({ where: this.#where(type, cond ?? {}) });
  }

  async #insert(row: NewRow): Promise<void> {
    await this.#table.create({ data: { domain: this.#domain, ...row } });
  }

  async #remove(type: string, cond: Cond): Promise<boolean> {
    const result = await this.#table.deleteMany({
      where: this.#where(type, cond),
    });
    return result.count > 0;
  }

  /**
   * Throw 404 if the group does not exist
   * 组不存在时抛出 404
   */
  async #requireGroup(groupId: string): Promise<void> {
    if (!(await this.#first(TYPE_GROUP, { v0: groupId }))) useException(`Group ${groupId} not found`, { status: 404 });
  }

  /**
   * Direct parent-group map: read fresh each time
   * 直接父组映射：每次都重新读取
   */
  async #parentMap(): Promise<Map<string, string[]>> {
    return collectParents(await this.#rows(TYPE_PARENT));
  }

  async #directGroupsOf(userId: string | number): Promise<string[]> {
    return (await this.#rows(TYPE_MEMBER, { v0: String(userId) })).map((row) => row.v1);
  }

  async #effectiveGroupsOf(userId: string | number): Promise<string[]> {
    const direct = await this.#directGroupsOf(userId);
    return direct.length ? effectiveGroups(direct, await this.#parentMap()) : [];
  }

  /**
   * Grant rows for the given groups
   * 指定各组的授权行
   */
  async #grantRows(groupIds: string[], action?: string): Promise<Row[]> {
    if (groupIds.length === 0) return [];
    const cond: Cond = { v0: { in: groupIds } };
    if (action !== undefined) cond.v1 = action;
    return this.#rows(TYPE_GRANT, cond);
  }

  async #resolve(userId: string | number, action: string, ctx?: Record<string, unknown>): Promise<Scope> {
    const ids = await this.#effectiveGroupsOf(userId);
    const rows = await this.#grantRows(ids, action);
    const result: Scope = { own: false, minLevel: null };
    const user = rows.some((row) => row.when) ? await this.#findUser(userId) : null;
    const context = user ? { ...ctx, user } : null;
    for (const { level, when } of rows) {
      if (!Number.isInteger(level) || level < MIN_LEVEL || level > MAX_LEVEL) continue;
      if (typeof when !== "string" || (when && !(context && evaluateCondition(when, context)))) continue;
      if (level === 0) result.own = true;
      else result.minLevel = Math.min(result.minLevel ?? level, level);
    }
    return result;
  }

  /**
   * Whether the user's data scope covers a single row (shared by `assert`)
   * 用户的数据范围是否覆盖某一行（由 `assert` 共用）
   */
  async #covers(userId: string | number, action: string, row: unknown, ctx?: Record<string, unknown>): Promise<boolean> {
    const { own, minLevel } = await this.#resolve(userId, action, ctx);
    if (minLevel === 1) return true;
    if (!row || typeof row !== "object") return false;
    const { creatorId, groupId } = row as Record<string, unknown>;
    if (own && isId(creatorId) && String(creatorId) === String(userId)) return true;
    if (minLevel === null || !isId(groupId)) return false;
    const group = await this.#first(TYPE_GROUP, { v0: String(groupId) });
    return group !== null && group.level >= minLevel;
  }

  /**
   * Unified fallback for check/query failures
   * 检查 / 查询失败时统一的兜底处理
   */
  #denied<T>(method: string, error: unknown, fallback: T, hint = "treating as no permission"): T {
    log.error(`rbac.${method} failed, ${hint}: ${errMessage(error)}`);
    return fallback;
  }

  /**
   * Run a read/check path, degrading to `fallback` when storage fails (fail-closed)
   * 执行读取 / 检查流程，存储失败时降级为 `fallback`（fail-closed）
   */
  async #guard<T>(method: string, fallback: T, run: () => Promise<T>, hint?: string): Promise<T> {
    try {
      return await run();
    } catch (error) {
      return this.#denied(method, error, fallback, hint);
    }
  }

  /**
   * Look up the User table by primary key (only called when when is non-empty)
   * 按主键查询 User 表（仅在 when 非空时调用）
   */
  async #findUser(userId: string | number): Promise<RbacUser | null> {
    const db = this.#db as unknown as Record<string, { findUnique(args: { where: { id: string | number } }): Promise<RbacUser | null> } | undefined>;
    const model = db[this.#userModel] ?? useException(`Model '${this.#userModel}' not found`);
    // The id column may be typed differently from the caller's value, so try the canonical
    // string form and the numeric form of the same id as well.
    //
    // id 列的类型可能与调用方传入的值不同，因此同时尝试规范的字符串形式
    // 和同一个 id 的数值形式。
    const candidates = new Set<string | number>([userId, String(userId)]);
    const numeric = Number(String(userId));
    if (Number.isSafeInteger(numeric) && String(numeric) === String(userId)) candidates.add(numeric);

    let lastError: unknown;
    for (const id of candidates) {
      try {
        const found = await model.findUnique({ where: { id } });
        if (found) return found;
        lastError = undefined;
      } catch (error) {
        lastError = error;
      }
    }
    if (lastError !== undefined) throw lastError;
    return null;
  }
}

function isId(value: unknown): value is string | number {
  return typeof value === "string" || typeof value === "number";
}

// ── Helpers ────────────────────────────────────────────────────────────────
// ── 辅助函数 ────────────────────────────────────────────────────────────────

/**
 * Directory row → Group
 * 目录行 → Group
 */
function toGroup(row: Row): Group {
  return {
    id: row.v0,
    level: row.level,
    name: row.v2 || undefined,
  };
}

/**
 * Grant row → public Grant
 * 授权行 → 对外的 Grant
 */
function toGrant(row: Row): Grant {
  const grant: Grant = { groupId: row.v0, action: row.v1, level: row.level };
  if (row.when) grant.when = row.when;
  return grant;
}

/**
 * Normalize when
 * 规范化 when
 */
function normalizeWhen(when?: string): string {
  if (when === undefined) return "";
  if (typeof when !== "string") useException("when must be a string", { status: 400 });
  const value = when.trim();
  if (value.length > MAX_CONDITION_LENGTH)
    useException(`when exceeds ${MAX_CONDITION_LENGTH} characters`, {
      status: 400,
    });
  return value;
}

/**
 * Non-empty validation
 * 非空校验
 */
function requireValue(value: string, name: string): void {
  if (typeof value !== "string" || value.length === 0) useException(`${name} must be a non-empty string`, { status: 400 });
}

/**
 * Group level must be an integer from 1 to 12
 * 组级别必须是 1 到 12 的整数
 */
function requireGroupLevel(level: number): void {
  if (typeof level !== "number" || !Number.isInteger(level) || level < MIN_GROUP_LEVEL || level > MAX_LEVEL) {
    useException(`group level must be an integer between ${MIN_GROUP_LEVEL} and ${MAX_LEVEL}`, { status: 400 });
  }
}

/**
 * Grant level must be an integer from 0 to 12 (0=own data, 1=full access, 2~12=group scope)
 * 授权级别必须是 0 到 12 的整数（0=自己的数据，1=完全访问，2~12=组范围）
 */
function requireScopeLevel(level: number): void {
  if (typeof level !== "number" || !Number.isInteger(level) || level < MIN_LEVEL || level > MAX_LEVEL) {
    useException(`grant level must be an integer between ${MIN_LEVEL} and ${MAX_LEVEL} (0=self, 1=full access)`, { status: 400 });
  }
}

/**
 * Effective groups: direct groups ∪ all ancestors (looking upward)
 * 有效组：直接组 ∪ 所有祖先组（向上查找）
 */
function effectiveGroups(groupIds: string[], parentByGroup: Map<string, string[]>): string[] {
  const groups = new Set(groupIds);
  const visited = new Set<string>();
  const stack = [...groups].reverse();
  while (stack.length) {
    const id = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    groups.add(id);
    for (const parent of parentByGroup.get(id) ?? []) stack.push(parent);
  }
  return [...groups];
}

/**
 * Child → parent map
 * 子组 → 父组映射
 */
function collectParents(rows: Row[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.v1) continue;
    const parents = map.get(row.v0);
    if (parents) parents.push(row.v1);
    else map.set(row.v0, [row.v1]);
  }
  return map;
}
