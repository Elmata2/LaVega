import { getProductionInspector } from "../src/board.js";

function handle(request: Request): Promise<Response> {
  return getProductionInspector()(request);
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const HEAD = handle;
export const OPTIONS = handle;
