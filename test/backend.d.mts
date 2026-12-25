export interface Call {
  url: URL;
  path: string;
  method?: string;
  headers: Record<string, string>;
  // biome-ignore lint/suspicious/noExplicitAny: request bodies differ per endpoint
  body: any;
}

export function backend(options?: {
  pageCap?: number;
  override?: (call: Call, calls: Call[]) => Response | undefined | Promise<Response | undefined>;
}): {
  fetch: typeof fetch;
  calls: Call[];
  json: (body: unknown, status?: number) => Response;
  paths: () => string[];
};
