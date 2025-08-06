import { env } from "@/env.mjs";
import { PDFLoader } from "langchain/document_loaders/fs/pdf";
import { RecursiveCharacterTextSplitter } from "langchain/text_splitter";
import OpenAI from "openai";

export const generateFlashcards = async (
  fileUrl: string,
  maxPagesAllowed: number,
) => {
  const response = await fetch(fileUrl);
  const blob = await response.blob();
  const loader = new PDFLoader(blob);

  const pageLevelDocs = await loader.load();
  const pageCount = pageLevelDocs.length;

  if (pageCount > maxPagesAllowed) {
    throw new Error(
      `Document to generate flashcards can have at max ${maxPagesAllowed} pages. Upgrade to use larger documents.`,
    );
  }

  const textSplitter = new RecursiveCharacterTextSplitter({
    chunkSize: 1000,
    chunkOverlap: 200,
  });

  const splitDocs = await textSplitter.splitDocuments(pageLevelDocs);
  let docContents = splitDocs.map((doc) => {
    return doc.pageContent.replace(/\n/g, " ");
  });

  // Randomly select chunks if we have too many
  if (docContents.length > 10) {
    const indexSet = new Set<number>();
    while (indexSet.size < 10) {
      const randomIndex = Math.floor(Math.random() * docContents.length);
      indexSet.add(randomIndex);
    }
    docContents = Array.from(indexSet).map(i => docContents[i]);
  }

  // Generate flashcard Q&A using OpenAI chat completion
  const openai = new OpenAI({ apiKey: env.OPENAI_API_KEY });
  console.log("Generating flashcards from", docContents.length, "text chunks");
  
  const res = await Promise.allSettled(
    docContents.map((content) =>
      openai.chat.completions.create({
        model: "gpt-3.5-turbo",
        max_tokens: 2048,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: `You are an AI assistant that generates question-answer pairs from text. Provide up to two concise Q&A pairs per input segment in a JSON array where each element is an object with { "question", "answer" }. Ensure valid JSON format with no extra commentary. Example: [{"question":"What is AI?","answer":"Artificial Intelligence"}]`,
          },
          {
            role: "user",
            content: `Create question-answer pairs for the following text:\n\n${content}`,
          },
        ],
      }),
    ),
  );
  // console.log("🚀 ~ generateFlashcards ~ res:", res)
  res.map(ele => console.log(ele?.value.choices[0]?.message.content))

  const newRes = res.map((item) =>
    item.status === "fulfilled"
      ? item.value.choices[0]?.message.content?.replaceAll("\n", "")
      : "",
  );
  console.log("🚀 ~ generateFlashcards ~ newRes:", newRes)

  const formatted = newRes.map((item) => {
    if (!item) {
      return [];
    }
    
    try {
      // Handle both array and object formats
      // console.log("🚀 ~ generateFlashcards ~ formatted:", formatted)
      const parsed = JSON.parse(item);
      return parsed;
      // return Array.isArray(parsed) ? parsed : parsed.pairs || [];
    } catch (err: any) {
      console.error("JSON parse error:", err.message, "Content:", item);
      return [];
    }
  });

  const flatArr: FlashcardType[] = formatted.flat().filter((item) => {
    return item && item.question && item.answer;
  });
  
  return flatArr;
};

interface FlashcardType {
  question: string;
  answer: string;
}