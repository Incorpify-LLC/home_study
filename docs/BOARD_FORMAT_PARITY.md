# 2027 Board-Format Question Mix

Home Study assignments were objective-only: 592 reviewed questions across 116 templates were
all `single_choice` or `numeric`. ICSE/ISC papers are not MCQ-only, and the learners asked for
constructed-response practice. This document records the researched question-mix, the data
model, and the grading approach.

## What the board papers actually contain

Official CISCE documents retrieved for the 2027 examination year (see `CURRICULUM_SOURCES.md`
for the full source list and retrieval dates):

- ICSE Mathematics (51): one theory paper, 3 hours, 80 marks. Pattern from the current
  paper series: Section A compulsory (includes 1-mark MCQs and short structured items),
  Section B offers internal choice with longer structured questions.
- ICSE Science (52) Physics: one theory paper, 2 hours, 80 marks, Sections A and B
  (Section B: attempt any four of six 10-mark structured questions; archetype weightages
  recorded in `src/board/blueprints.ts`).
- ISC Accountancy (858): one theory paper, 3 hours, 80 marks in three sections; Section A
  (60 marks) is compulsory, choice between Section B and C; long application problems with
  weightages per unit (e.g. Partnership Fundamentals 11, Reconstitution 15).
- ISC Commerce (857): one theory paper, 3 hours, 80 marks with unit weightages
  (e.g. 10/25/5/5/5/10/10/10); short 2-3 mark answers plus long application/essay answers.

Blueprint-derived archetype weightage across these papers, which the assignment mix mirrors:

- 1-mark objective items: roughly 15-25% of marks.
- short structured answers (define/state/reason/distinguish, 2-3 marks): roughly 35-40%.
- long structured or essay answers (multi-part, derivations, application problems, 4-5+ marks):
  roughly 40-45%.

## Assignment question mix

Every reviewed assignment template is arranged to a 10-mark mix:

| Slot | Type                                               | Marks each | Count | Marks |
| ---- | -------------------------------------------------- | ---------- | ----- | ----- |
| 1-2  | `single_choice` (objective)                        | 1          | 2     | 2     |
| 3-4  | `short_response` (define/state/reason/distinguish) | 2          | 2     | 4     |
| 5    | `long_response` (multi-part structured/essay)      | 4          | 1     | 4     |

Rationale: daily chapters are 35-45 minute practice sessions, so a 10-mark sheet that a
learner can genuinely write is the right size; the 20/40/40 split tracks the board
weightage above while keeping MCQ practice (the existing reviewed objective bank supplies
the MCQ slots). Short items train the two-mark "define/give reason" register; long items
train the Section B/Part II register with sub-parts and worked steps.

Class VIII follows the same mix: it is not a board year, but the practice format prepares
the learners for the ICSE pattern and keeps the interface uniform. Its topics remain
CISCE Upper Primary scope, not a 2027 board syllabus.

## Data model

- `questions.question_type` gains `short_response` and `long_response` (CHECK constraint
  widened by table rebuild in `0021_response_question_types.sql`; existing rows unchanged).
- `short_response` answer payload: `{ "modelAnswer": "...", "criteria": [{ "id": "c1",
"description": "...", "marks": 1 }, ...] }`; criterion marks sum to the question's marks.
- `long_response` uses the same payload shape; its prompt carries the sub-parts.
- Learner responses for both types are `{ "text": "..." }` with a length bound
  (short: 5-600 characters; long: 5-4000 characters).

## Grading

- Objective types keep deterministic graders (`src/board/grade.ts`, unchanged).
- `short_response`/`long_response` are constructed-response: on submission they are stored
  with `objective_score = NULL` — never auto-scored 0.
- The learner immediately sees their own written answer beside the model answer and its
  marking criteria, and self-checks by selecting the criteria genuinely covered. This is
  a visible, criterion-level self-assessment (standard exam-prep marking-scheme practice),
  not an opaque automated score; the parent can see the same evidence in the exercise
  review. No learner text is sent to any third party.
- Aggregate percentage uses `COALESCE(final_score, objective_score, 0)` per question, so
  pending self-check items count 0 until the learner completes the check; the interface
  labels how many marks are pending so the number is never mistaken for a judged score.
- Mastery ratio after submission is computed over objectively-scored marks only, so an
  un-self-checked sheet cannot push a learner into `needs_review` by itself.

## Continuity guarantees

- Historical assignments, attempts, and corrections are untouched: past submissions keep
  their original questions and scores.
- Assignment rows not yet started (no saved responses) are deleted once so the template
  items are re-cloned with the new mix on the learner's next visit; nothing submitted or
  in progress with saved work is modified.
- Warmup questions are filtered to `single_choice`, matching the warmup renderer.
- Retired templates and their videos remain for history.
