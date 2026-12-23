import { z } from "zod";

/** Shape check only; the WebAuthn library verifies the contents. */
export const credentialSchema = z.looseObject({
  id: z.string().min(1).max(2048),
  rawId: z.string().min(1).max(2048),
  type: z.literal("public-key"),
  response: z.looseObject({ clientDataJSON: z.string().min(1) }),
});
