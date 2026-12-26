import { z } from 'zod';

const chatHistoryItemSchema = z
  .object({
    role: z.enum(['user', 'assistant']),
    content: z.string().trim().min(1).max(2000),
  })
  .strict();

export const aiChatSchema = z
  .object({
    message: z
      .string()
      .trim()
      .min(1, 'Message cannot be empty')
      .max(1000, 'Message must not exceed 1000 characters'),
    history: z.array(chatHistoryItemSchema).max(10).optional(),
  })
  .strict();

export type AiChatInput = z.infer<typeof aiChatSchema>;
