import { Injectable, NotFoundException } from "@nestjs/common";
import { z } from "zod";
import { FlashcardsService } from "../flashcards/flashcards.service";
import { QuizService } from "../quiz/quiz.service";
import type { WhatsAppReply } from "./whatsapp-meta";

const UUID = z.string().uuid();
const grades = z.union([
  z.literal(0),
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
]);
const letters = "ABCDEF";
const flashcardCommand =
  /^(?:decks|deck new\s+.+|card add\s+.+|study\s+.+|flip\s+.+|rate\s+.+)$/is;
const quizCommand = /^(?:quizzes|quiz\s+.+)$/i;

@Injectable()
export class WhatsAppStudyService {
  constructor(
    private readonly flashcards: FlashcardsService,
    private readonly quizzes: QuizService,
  ) {}

  recognizes(text: string) {
    return flashcardCommand.test(text) || quizCommand.test(text);
  }

  async reply(text: string, userId: string): Promise<WhatsAppReply | null> {
    try {
      if (flashcardCommand.test(text))
        return await this.flashcardReply(text, userId);
      if (quizCommand.test(text)) return await this.quizReply(text, userId);
      return null;
    } catch (error) {
      if (error instanceof NotFoundException) {
        return {
          text: "That study item is unavailable. Reply DECKS or QUIZZES to see the items on your account.",
        };
      }
      throw error;
    }
  }

  private async flashcardReply(
    text: string,
    userId: string,
  ): Promise<WhatsAppReply> {
    if (/^decks$/i.test(text)) {
      const decks = (await this.flashcards.findAllDecksByUser(userId)).slice(
        0,
        5,
      );
      return {
        text: decks.length
          ? decks
              .map(
                (deck) => `${deck.title.slice(0, 200)}\nSend STUDY ${deck.id}`,
              )
              .join("\n\n")
          : "You have no flashcard decks yet. Send DECK NEW followed by a title.",
      };
    }
    const newDeck = /^deck new\s+(.+)$/i.exec(text);
    if (newDeck) {
      const title = newDeck[1].trim();
      if (!title || title.length > 150) {
        return {
          text: "Send DECK NEW followed by a title up to 150 characters.",
        };
      }
      const deck = await this.flashcards.createDeck(userId, { title });
      return {
        text: `Created “${deck.title}”. Add a card with CARD ADD ${deck.id} question | answer.`,
      };
    }
    const newCard = /^card add\s+(\S+)\s+([^|]+)\|(.+)$/is.exec(text);
    if (newCard) {
      const deckId = newCard[1].toLowerCase();
      const front = newCard[2].trim();
      const back = newCard[3].trim();
      if (
        !UUID.safeParse(deckId).success ||
        !front ||
        !back ||
        front.length > 1500 ||
        back.length > 1500
      ) {
        return {
          text: "Send CARD ADD followed by a deck ID and question | answer. Use up to 1,500 characters per side.",
        };
      }
      await this.flashcards.createCard(userId, { deckId, front, back });
      return { text: `Card added. Send STUDY ${deckId} to review the deck.` };
    }
    const action = /^(study|flip|rate)\s+(\S+)(?:\s+([0-5]))?$/i.exec(text);
    if (!action || !UUID.safeParse(action[2]).success) {
      return { text: "Reply DECKS to see which decks you can study." };
    }
    const operation = action[1].toLowerCase();
    const id = action[2].toLowerCase();
    if (operation === "study" && action[3] === undefined) {
      const [card] = await this.flashcards.getCardsForReview(
        id,
        userId,
        1,
        true,
      );
      return {
        text: card
          ? `${card.front.slice(0, 2200)}\n\nSend FLIP ${card.id} when you're ready for the answer.`
          : "No cards in this deck are due for review.",
      };
    }
    if (operation === "flip" && action[3] === undefined) {
      const card = await this.flashcards.getOwnedCard(id, userId);
      return {
        text: `${card.back.slice(0, 2200)}\n\nSend RATE ${card.id} followed by a number from 0 (couldn't recall) to 5 (easy to recall).`,
      };
    }
    if (operation === "rate" && action[3] !== undefined) {
      const quality = grades.parse(Number(action[3]));
      const card = await this.flashcards.getOwnedCard(id, userId);
      await this.flashcards.reviewCard(id, userId, { quality });
      return {
        text: `Review saved. Send STUDY ${card.deckId} for the next card.`,
      };
    }
    return {
      text: "Send RATE followed by the card ID and a number from 0 to 5, or reply DECKS.",
    };
  }

  private async quizReply(
    text: string,
    userId: string,
  ): Promise<WhatsAppReply> {
    if (/^quizzes$/i.test(text)) {
      const quizzes = (await this.quizzes.findAllByUser(userId))
        .sort(
          (left, right) =>
            (right.createdAt?.getTime() ?? 0) -
            (left.createdAt?.getTime() ?? 0),
        )
        .slice(0, 5);
      const items = quizzes.map(
        (quiz) => `${quiz.title.slice(0, 200)}\nSend QUIZ ${quiz.id}`,
      );
      return {
        text: [
          ...items,
          "To make a quiz, send QUIZ NEW followed by a topic.",
        ].join("\n\n"),
      };
    }
    const create = /^quiz new\s+(.+)$/i.exec(text);
    if (create) {
      const topic = create[1].trim();
      if (!topic || topic.length > 140)
        return {
          text: "Send QUIZ NEW followed by a topic up to 140 characters.",
        };
      const quiz = await this.quizzes.generate(userId, {
        topic,
        questionCount: 5,
      });
      return {
        text: quiz
          ? `Created “${quiz.title}”. Send QUIZ ${quiz.id} to start.`
          : "I couldn't create that quiz. Try a shorter topic.",
      };
    }
    const submit = /^quiz submit\s+(\S+)\s+([a-f\s]+)$/i.exec(text);
    const show = /^quiz\s+(\S+)(?:\s+(\d{1,4}))?$/i.exec(text);
    const id = (submit ?? show)?.[1].toLowerCase();
    if (!UUID.safeParse(id).success || !id)
      return { text: "Reply QUIZZES to see your quizzes." };
    const quiz = await this.quizzes.findOne(userId, id);
    if (!quiz?.questions.length)
      return {
        text: "This quiz is unavailable. Reply QUIZZES to see the quizzes on your account.",
      };

    if (submit) {
      const answers = Array.from(
        submit[2].replace(/\s/g, "").toUpperCase(),
        (answer) => letters.indexOf(answer),
      );
      if (
        answers.length !== quiz.questions.length ||
        answers.some(
          (answer, index) => answer >= quiz.questions[index].options.length,
        )
      ) {
        return {
          text: `Send one valid letter per question in order. This quiz has ${quiz.questions.length} questions.`,
        };
      }
      const result = await this.quizzes.submit(userId, id, { answers });
      const corrections = result.results
        .flatMap((item, index) =>
          item.correct
            ? []
            : [
                `Question ${index + 1}: ${item.correctAnswer?.slice(0, 180) || "Answer unavailable"}` +
                  (item.explanation
                    ? "\n" + item.explanation.slice(0, 220)
                    : ""),
              ],
        )
        .slice(0, 5);
      return {
        text: [
          `Score: ${result.score}/${result.totalQuestions}. Your attempt was saved.`,
          ...corrections,
        ].join("\n\n"),
      };
    }

    const index = Number(show?.[2] ?? 1) - 1;
    const question = quiz.questions[index];
    if (!question)
      return { text: `Choose a question from 1 to ${quiz.questions.length}.` };
    const options = question.options.map(
      (option, position) => `${letters[position]}. ${option.slice(0, 250)}`,
    );
    const instructions =
      index + 1 < quiz.questions.length
        ? `Keep your answer letter. Send QUIZ ${id} ${index + 2} for the next question.`
        : `Send QUIZ SUBMIT ${id} followed by all your answer letters in order.`;
    return {
      text: [
        `Question ${index + 1}/${quiz.questions.length}\n${question.questionText.slice(0, 1200)}`,
        options.join("\n"),
        instructions,
      ].join("\n\n"),
    };
  }
}
