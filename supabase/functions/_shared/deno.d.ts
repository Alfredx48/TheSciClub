/** What the edge functions use of Deno, for the type check; the platform provides the real one. */
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};
