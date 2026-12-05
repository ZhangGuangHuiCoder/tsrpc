import { Controller, Mutation, Raw, zod } from "@ofis/tsrpc";

const fileInput = zod.object({
  file: zod.instanceof(File),
  title: zod.string().optional(),
}).meta({ examples: [] });

@Controller({ tag: "Files" })
export class UploadController {
  /** When a client input contains a File, it is sent as multipart automatically and the server receives a File object directly */
  @Mutation({ schema: fileInput, summary: "Upload file" })
  async file(input: zod.infer<typeof fileInput>) {
    return {
      title: input.title ?? input.file.name,
      name: input.file.name,
      mime: input.file.type || "application/octet-stream",
      size: input.file.size,
    };
  }

  /** @Raw returns a native Response directly, without JSON wrapping */
  @Raw({ summary: "Download logo" })
  async logo() {
    const res = await fetch("https://tsorm.js.org/logo.svg");
    return new Response(await res.arrayBuffer(), {
      headers: { "content-type": "image/svg+xml" },
    });
  }
}
