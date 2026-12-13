import { describe, expect, it } from "vitest";

import { answerText, commentWords, hideContacts, replyText, type CommentPart } from "./comments";

/** The parts as one string, with the hidden ones as [number] and [email]. */
const shown = (parts: CommentPart[]) => parts.map((p) => ("text" in p ? p.text : `[${p.hidden}]`)).join("");

describe("hideContacts", () => {
  it.each([
    ["Ring mig på 070-123 45 67 tack", "Ring mig på [number] tack"],
    ["Ring mig på 0701234567.", "Ring mig på [number]."],
    ["Nummer +46 70 123 45 67 eller 08-123 456 78", "Nummer [number] eller [number]"],
    ["Mitt personnummer är 19800101-1234", "Mitt personnummer är [number]"],
    ["Personnummer 800101-1234 och 800101 1234", "Personnummer [number] och [number]"],
    ["Hemnummer 031.12.34.56", "Hemnummer [number]"],
    ["Mejla anna.svensson@example.com eller Anna@Exempel.se.", "Mejla [email] eller [email]."],
  ])("hides contact details: %s", (text, expected) => {
    expect(shown(hideContacts(text))).toBe(expected);
  });

  it.each([
    "Fick vänta 45 minuter, kl 10.30 - 11.15",
    "Tiden var den 2026-12-13 och den 13/12",
    "Kostade 1 500 kr, sedan 12 000 kronor",
    "Bra! 10 av 10",
    "Tandläkaren var jättebra, inga nummer här.",
  ])("keeps times, dates and amounts: %s", (text) => {
    expect(hideContacts(text)).toEqual([{ text }]);
  });

  it("keeps the text around a hidden part", () => {
    expect(hideContacts("Ring 0701234567")).toEqual([{ text: "Ring " }, { hidden: "number" }]);
    expect(hideContacts("a@b.se")).toEqual([{ hidden: "email" }]);
    expect(hideContacts("")).toEqual([]);
  });

  it("doesn't hide the digits of an e-mail address a second time", () => {
    expect(shown(hideContacts("Skriv till kund1234567@example.com"))).toBe("Skriv till [email]");
  });
});

describe("answerText", () => {
  it("takes away the score first", () => {
    expect(answerText("9 Bra bemötande", 9)).toBe("Bra bemötande");
    expect(answerText("10, väldigt nöjd!", 10)).toBe("väldigt nöjd!");
    expect(answerText(" 3. Fick vänta länge ", 3)).toBe("Fick vänta länge");
    expect(answerText("8\nTrevlig personal", 8)).toBe("Trevlig personal");
  });

  it("is null without anything beyond the score", () => {
    expect(answerText("9", 9)).toBeNull();
    expect(answerText(" 10. ", 10)).toBeNull();
    expect(answerText("", null)).toBeNull();
    expect(answerText(null, 7)).toBeNull();
    expect(answerText("9/10", 9)).toBeNull();
    expect(answerText("10 :)", 10)).toBeNull();
    expect(answerText("11", null)).toBeNull();
  });

  it("keeps a text without a score", () => {
    expect(answerText("Vem är det här?", null)).toBe("Vem är det här?");
  });

  it("keeps a number first that isn't the score", () => {
    expect(answerText("10 minuter sen", 3)).toBe("10 minuter sen");
    expect(answerText("Bra men dyrt", 7)).toBe("Bra men dyrt");
    expect(answerText("5 stjärnor", null)).toBe("5 stjärnor");
  });
});

describe("replyText", () => {
  it("trims, and is null when empty", () => {
    expect(replyText("  Ja, ring mig  ")).toBe("Ja, ring mig");
    expect(replyText("   ")).toBeNull();
    expect(replyText(null)).toBeNull();
  });
});

describe("commentWords", () => {
  it("searches both texts but not the hidden parts", () => {
    const words = commentWords({
      text: [{ text: "Lång Väntetid, ring " }, { hidden: "number" }],
      reply: { day: "2026-12-10", text: [{ text: "Parkeringen" }] },
    });
    expect(words).toContain("väntetid");
    expect(words).toContain("parkeringen");
    expect(words).not.toContain("number");
  });
});
