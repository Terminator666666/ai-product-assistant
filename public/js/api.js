export const taskPath = id => `/api/tasks/${encodeURIComponent(id)}`;

export async function request(path, options = {}) {
  const { body, method = 'GET' } = options;
  const response = await fetch(path, {
    method,
    signal: AbortSignal.timeout(15000),
    headers: body == null ? undefined : { 'Content-Type': 'application/json' },
    body: body == null ? undefined : JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.ok) {
    const message = data.error?.message || (typeof data.error === 'string' && data.error) || data.message;
    const error = new Error(message || `服务请求失败（HTTP ${response.status}）`);
    error.status = response.status;
    throw error;
  }
  return data;
}

export function errorMessage(error) {
  if (error?.name === 'TimeoutError') return '连接服务超时，请稍后重试。';
  if (error instanceof TypeError) return '暂时无法连接服务，请检查网络后重试。';
  return error?.message || '操作失败，请稍后重试。';
}
