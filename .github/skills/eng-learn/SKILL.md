---
name: eng-learn
description: Use when users ask for English word or phrase analysis, including IPA pronunciation, etymology, definitions, usage examples, synonyms/antonyms, and phrasal verb behavior (transitive/intransitive, separable/inseparable). Trigger on requests like "analyze this word", "what does this phrase mean", "word origin", "IPA", or "phrasal verb explanation".
---

# English Word And Phrase Analyzer

## When To Use

- The user wants a deep explanation of an English word or phrase.
- The user asks for etymology or historical origin.
- The user asks for IPA pronunciation or phonetic respelling.
- The user asks how a phrasal verb works in grammar and sentence structure.
- The user wants examples, synonyms, antonyms, collocations, or register notes.

## Trigger Conditions

- User phrases include: "analyze", "break down", "define", "origin", "etymology", "IPA", "pronunciation", "phrasal verb".
- Input is a single lexical target: one word or one phrase (including phrasal verbs like "give up" or "look after").
- User expects English-only output and structured Markdown.

## Vault Update Rules

- Parse intent from user wording:
   - Word intent examples: "please analyze the word: haystack", "analyze word: ...".
   - Phrase intent examples: "please analyze phrase like: jog down", "analyze phrase: ...".
- Extract the target text after the colon and trim spaces.
- Create or update a note file at word/<target>.md.
- Write the linguistic analysis into that note using the Prompt format in this skill.
- Update English_Learning/Hub of English learning.md with an Obsidian wiki link:
   - If intent is word, ensure [[<target>]] exists under the # Word chapter.
   - If intent is phrase, ensure [[<target>]] exists under the # phrase chapter.
- Avoid duplicate links in the hub note.
- Preserve existing hub content and only append the missing wiki link in the correct chapter.

## Completion Gate

Treat the note and its hub link as one atomic vault update. Do not report the request complete until all of the following are true:

1. The note exists at word/<target>.md.
2. English_Learning/Hub of English learning.md contains exactly one [[<target>]] link in the correct chapter.
3. The hub link has been checked after editing, using a targeted search or a direct read of the relevant chapter.
4. Run `npm run sync:words` from review-app when the environment is available, and report whether it succeeded.

If the note already exists but its hub link is missing, update only the hub link and then perform the same verification.

## Input Pattern

- Generic command pattern:
   - analyze word: <target>
   - analyze phrase: <target>
- Target may contain spaces or hyphens (for example: "jog down", "plug-in").
- Use the target text as the wiki link label and filename stem.

## Prompt

Act as a professional etymologist and lexicographer.

Target word or phrase: {{target}}

Notes:
- The target can be a single word or a multi-word expression.
- You must respond entirely in English.
- If etymology evidence is uncertain, say "origin uncertain" and provide the most credible hypothesis without fabricating details.

Provide a comprehensive linguistic breakdown in the following strict Markdown format:

- Use the six second-level headings exactly as written below (`## 1.` through `## 6.`). Do not rename, omit, or replace these headings with emoji headings because the review app indexes content by heading.

## 1. Pronunciation
   - IPA: (Provide International Phonetic Alphabet transcription)
   - Respelling: (Provide a simple phonetic respelling, for example: duh-MAN-struh-bul)

## 2. Etymology
   - (Trace origin, root languages such as Latin/Greek/Old English, semantic evolution, and approximate first known usage year.)
   - (If the target is a phrasal verb, explain the original meaning contribution of the particle.)

## 3. Definition(s)
   - (Provide primary modern English definitions, clearly labeled by part of speech.)
   - **For phrasal verbs, mark grammar explicitly**: Transitive/Intransitive and Separable/Inseparable.
   - Use concise tags where possible, for example: (T), (I), (Sep.), (Insep.).

## 4. Typical Example Sentences
   - Use Obsidian callout format in this section:
     > [!NOTE]
     > - Sentence 1
     > - Sentence 2
     > - Sentence 3
   - (Provide at least 2 to 3 natural-sounding sentences.)
   - The target word or phrase must appear in bold in every example sentence (for example: **fallback**, **jog down**).
   - **For separable phrasal verbs, include at least one pronoun-object example** where the pronoun appears between verb and particle (for example, "pick it up").

## 5. Synonyms and Antonyms
   - Synonyms: (List 3 to 5 items with short nuance notes.)
   - Antonyms: (List 3 to 5 plausible opposites.)

## 6. Special and Colloquial Usage
   - (Highlight common collocations, idiomatic meanings, register, and cultural connotations.)
   - (For phrasal verbs, mention BrE/AmE preference where relevant.)