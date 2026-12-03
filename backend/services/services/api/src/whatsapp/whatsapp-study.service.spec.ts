import { NotFoundException } from "@nestjs/common";
import type { FlashcardsService } from "../flashcards/flashcards.service";
import type { QuizService } from "../quiz/quiz.service";
import { WhatsAppStudyService } from "./whatsapp-study.service";

describe("WhatsApp study", () => {
  const user = "linked-user";
  const id = "8395883c-2382-4a6d-af33-17f08c55b85a";
  const cardId = "7378538e-9537-4ce6-ae91-61c77a016e40";
  const card = {
    id: cardId,
    deckId: id,
    front: "What is the capital?",
    back: "Abuja",
  };
  const quiz = {
    id,
    title: "Geography",
    questions: [
      { questionText: "Capital of Nigeria?", options: ["Lagos", "Abuja"] },
      { questionText: "Capital of Ghana?", options: ["Accra", "Kumasi"] },
    ],
  };

  let flashcards: {
    createDeck: jest.Mock;
    createCard: jest.Mock;
    getCardsForReview: jest.Mock;
    getOwnedCard: jest.Mock;
    reviewCard: jest.Mock;
  };
  let quizzes: { findOne: jest.Mock; submit: jest.Mock; generate: jest.Mock };
  let service: WhatsAppStudyService;
  beforeEach(() => {
    flashcards = {
      createDeck: jest.fn().mockResolvedValue({ id, title: "Geography" }),
      createCard: jest.fn(),
      getCardsForReview: jest.fn().mockResolvedValue([card]),
      getOwnedCard: jest.fn().mockResolvedValue(card),
      reviewCard: jest.fn(),
    };
    quizzes = {
      findOne: jest.fn().mockResolvedValue(quiz),
      submit: jest
        .fn()
        .mockResolvedValue({ score: 2, totalQuestions: 2, results: [] }),
      generate: jest.fn().mockResolvedValue(quiz),
    };
    service = new WhatsAppStudyService(
      flashcards as unknown as FlashcardsService,
      quizzes as unknown as QuizService,
    );
  });

  it("creates and reviews cards in the linked user's deck without revealing the answer early", async () => {
    await service.reply("DECK NEW Geography", user);
    await service.reply(
      "CARD ADD " + id + " Capital of Nigeria? | Abuja",
      user,
    );
    expect(flashcards.createDeck).toHaveBeenCalledWith(user, {
      title: "Geography",
    });
    expect(flashcards.createCard).toHaveBeenCalledWith(user, {
      deckId: id,
      front: "Capital of Nigeria?",
      back: "Abuja",
    });
    const prompt = await service.reply("STUDY " + id, user);
    expect(prompt?.text).toContain(card.front);
    expect(prompt?.text).not.toContain(card.back);
    expect(flashcards.getCardsForReview).toHaveBeenCalledWith(
      id,
      user,
      1,
      true,
    );
    expect((await service.reply("FLIP " + cardId, user))?.text).toContain(
      card.back,
    );
    await service.reply("RATE " + cardId + " 6", user);
    expect(flashcards.reviewCard).not.toHaveBeenCalled();
    await service.reply("RATE " + cardId + " 5", user);
    expect(flashcards.reviewCard).toHaveBeenCalledWith(cardId, user, {
      quality: 5,
    });
  });

  it("does not save a review if the card is outside the linked account", async () => {
    flashcards.getOwnedCard.mockRejectedValueOnce(new NotFoundException());
    const reply = await service.reply("RATE " + cardId + " 5", user);
    expect(reply?.text).toContain("unavailable");
    expect(flashcards.reviewCard).not.toHaveBeenCalled();
  });

  it("generates an owned quiz, presents its questions and validates the answer sequence before scoring", async () => {
    await service.reply("QUIZ NEW Geography", user);
    expect(quizzes.generate).toHaveBeenCalledWith(user, {
      topic: "Geography",
      questionCount: 5,
    });
    const prompt = await service.reply("QUIZ " + id + " 2", user);
    expect(prompt?.text).toContain("Question 2/2");
    expect(prompt?.text).toContain("A. Accra");
    expect(quizzes.findOne).toHaveBeenCalledWith(user, id);
    await service.reply("QUIZ SUBMIT " + id + " BC", user);
    expect(quizzes.submit).not.toHaveBeenCalled();
    const result = await service.reply("QUIZ SUBMIT " + id + " B A", user);
    expect(result?.text).toContain("Score: 2/2");
    expect(quizzes.submit).toHaveBeenCalledWith(user, id, { answers: [1, 0] });
  });
});
