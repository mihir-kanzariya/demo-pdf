import { env } from "@/env.mjs";
import { openai } from "@/lib/openai";  // Create this file as shown below
import { flashcardFeedbackSchema } from "@/schema/flashcard";
import { flashcardEvaluateRouteSchema } from "@/schema/routes";
import { authOptions } from "@/server/auth";
import { prisma } from "@/server/db";
import OpenAI from "openai";
import { getServerSession } from "next-auth";

export const maxDuration = 30;

// Create @/lib/openai.ts with this content:

export async function POST(req: Request, res: Response) {
  const reqBody = await req.json();
  let { flashcardId, docId, prompt } =
    flashcardEvaluateRouteSchema.parse(reqBody);

  const session = await getServerSession(authOptions);
  if (!session) return new Response("Not found", { status: 404 });

  const doc = await prisma.document.findFirst({
    where: {
      id: docId,
      OR: [
        { ownerId: session?.user.id },
        {
          collaborators: {
            some: {
              userId: session?.user.id,
            },
          },
        },
      ],
    },
  });

  if (!doc) return new Response("Not found", { status: 404 });

  const flashcard = await prisma.flashcard.findFirst({
    where: {
      id: flashcardId,
    },
  });

  if (!flashcard) return new Response("Flashcard not found", { status: 404 });

  const reqPrompt = `Your task is to provide feedback for the user's response. Please format the information as follows:
  - Mention the aspects the user accurately identified
  - Highlight any mistakes or inaccuracies
  - Provide additional relevant information
  - Always maintain an encouraging tone

  <USER RESPONSE>
  ${prompt} 
  </USER RESPONSE>
  <QUESTION>
  ${flashcard.question}
  </QUESTION>
  <CORRECT ANSWER>
  ${flashcard.answer}
  </CORRECT ANSWER>`;

  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-3.5-turbo",
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `You are a helpful teaching assistant that provides feedback on flashcard responses. 
          Return JSON matching this schema: ${JSON.stringify(flashcardFeedbackSchema.shape)}`,
        },
        {
          role: "user",
          content: reqPrompt,
        },
      ],
      max_tokens: 1000,
      stream: false,
    });

    const result = completion.choices[0]?.message.content;
    if (!result) throw new Error("Empty response from OpenAI");

    const parsed = JSON.parse(result);
    const feedback = flashcardFeedbackSchema.parse(parsed);

    await prisma.flashcardAttempt.create({
      data: {
        userResponse: prompt,
        correctResponse: feedback.correctResponse,
        incorrectResponse: feedback.incorrectResponse,
        moreInfo: feedback.moreInfo,
        flashcard: {
          connect: {
            id: flashcardId,
          },
        },
        user: {
          connect: {
            id: session.user.id,
          },
        },
      },
    });

    return new Response(JSON.stringify(feedback), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    console.error("Flashcard feedback error:", error);
    return new Response("Error generating feedback", { status: 500 });
  }
}