# Changelog

## [0.2.0] - 2026-11-29

First working version. The repo used to hold only a README describing what I planned to build; this adds the actual code.

### Added
- Express API: auth with lockout, role-based access, patients, doctors and slot grid, appointments with OPD tokens, wards/beds/admissions, GST billing, audit log, dashboard
- No-show risk on every booking, from a separate FastAPI service; risk-aware overbooking rule with a per-doctor daily cap
- React frontend: login, dashboard, patients, appointment booking, bed board, billing
- Research code: synthetic data generator, model comparison, OPD session simulator, experiment script, write-up in `docs/research.md`
- Kaggle no-show dataset adapter
- Tests for all three parts, GitHub Actions CI, Docker Compose setup

### Changed
- README rewritten to describe what's actually implemented. Removed the accuracy and pilot numbers that weren't backed by any code.

## [0.1.0] - 2026-06-10

- Project README, licence and planning docs
