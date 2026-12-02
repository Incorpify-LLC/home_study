# Mixed-question content review

## Release scope

- 94 active reviewed assignment templates.
- Eight curriculum tracks: VIII Chemistry, VIII Mathematics, VIII Physics, X Chemistry, X Mathematics, X Physics, XII Accountancy and XII Commerce.
- 282 original constructed-response questions: 188 short responses and 94 long responses.
- Published assignment mix: two retained single-choice questions, two short responses and one four-part long response per template.
- Retired templates and submitted/in-progress historical assignment snapshots remain unchanged.

## Review method

1. Every template was mapped to its existing topic and learning objective.
2. Separate authoring passes produced the track-specific questions, model answers, rationales and marking criteria.
3. Independent reviewers checked every item rather than sampling. Numerical and accounting answers were recalculated; science equations, units and mechanisms were checked; Commerce terminology and case answers were checked against the curriculum scope.
4. All BLOCKER, HIGH, MEDIUM and LOW item-level findings were corrected.
5. Corrected items received fresh independent reviews. The final targeted release review found no BLOCKER, HIGH or MEDIUM item-level defects.
6. Deterministic validation checks exact template coverage, response shape, mark totals, four-part long-question structure, retained MCQ count and generated migration parity.

## Learner contract

- `short_response`: non-empty text, maximum 600 characters, worth 2 marks.
- `long_response`: non-empty text, maximum 4000 characters, worth 4 marks.
- Written responses are never auto-judged.
- After submission, learners see the model answer and marking criteria, select only the criteria genuinely covered, and save the resulting self-check.
- Unchecked written responses remain pending and do not count as incorrect mastery evidence.
- Warmup remains single-choice only.

## Reproducibility

Source data:

- `content/mixed-question-bank.json`
- `content/mixed-question-templates.json`

Generator:

```bash
node scripts/generate-mixed-question-content.mjs
```

Generated migration:

- `migrations/0022_mixed_question_content.sql`

The generator emits 282 reviewed questions and 470 template-item rows across 94 active templates. It also refreshes only unstarted assigned instances with no saved responses or attempts; work already started or submitted is preserved.
