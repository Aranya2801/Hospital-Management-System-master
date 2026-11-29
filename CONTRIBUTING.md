# Contributing

Issues and PRs are welcome.

## Setup

See "Running it" in the README. You don't need Docker or MySQL for development; the API uses SQLite.

## Before opening a PR

```bash
cd backend && npx eslint src tests && npm test
cd frontend && npm test && npm run build
cd ml_service && pytest -q
```

- Add a test for whatever you change in the API. The tests use an in-memory SQLite db, so they're fast.
- Money is always integer paise. Don't introduce floats for amounts.
- If you change the ML features, change both `ml_service/medcore_ml/features.py` and `backend/src/services/mlClient.js`.
- If you change anything under `ml_service/medcore_ml/`, re-run `python scripts/run_experiments.py` and commit the updated `results/` and figures, so `docs/research.md` stays in sync with the code.

## Commit messages

Short and in the imperative, e.g. `fix bed sort order in ward view`. A scope prefix like `api:` or `ml:` helps but isn't required.
