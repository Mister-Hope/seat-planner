/**
 * 深拷贝班级状态。
 *
 * `structuredClone` 不能克隆 Vue 的响应式 Proxy（会抛 DataCloneError），而班级状态本来 就是纯
 * JSON（config/board/students/constraints），序列化一次最稳、也最省事。
 */
export function cloneState<T>(value: T): T {
  // oxlint-disable-next-line unicorn/prefer-structured-clone -- structuredClone 无法克隆 Vue 响应式代理
  return JSON.parse(JSON.stringify(value)) as T;
}
