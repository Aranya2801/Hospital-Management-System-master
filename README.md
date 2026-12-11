<div align="center">

<img src="logo.png" alt="MedCore logo" width="96" height="96"/>

# MedCore HMS

A hospital management system for small and mid-sized Indian hospitals: OPD scheduling, patient records, wards, and GST billing. It also includes a study on **when a no-show prediction model actually helps a clinic**.

[![ci](https://github.com/Aranya2801/Hospital-Management-System-master/actions/workflows/ci.yml/badge.svg)](https://github.com/Aranya2801/Hospital-Management-System-master/actions/workflows/ci.yml)
![license](https://img.shields.io/badge/license-MIT-green)
[![demo](https://github.com/Aranya2801/Hospital-Management-System-master/actions/workflows/pages.yml/badge.svg)](https://github.com/Aranya2801/Hospital-Management-System-master/actions/workflows/pages.yml)

**Live demo: [aranya2801.github.io/Hospital-Management-System-master](https://aranya2801.github.io/Hospital-Management-System-master/)**

</div>

![appointments screen](docs/screenshots/appointments.png)

## What's in here

**The system** (Node/Express API + React frontend + Python ML service)

- **Patients**: registration with auto-generated MRN, duplicate detection, search by name/phone/MRN, soft delete
- **OPD scheduling**: 15-minute slot grid from each doctor's working hours, double-booking protection, check-in with OPD token numbers, a status workflow (scheduled → checked in → completed / no-show / cancelled)
- **No-show risk**: every booking gets a predicted no-show probability from the ML service. A slot can be **overbooked** only when the patient already in it is likely not to come.
- **Wards & beds**: live bed board, admit / transfer / discharge. Discharge frees the bed to *cleaning* and drafts the room bill.
- **Billing**: itemised bills in integer paise, per-line GST with CGST/SGST split, partial payments, no overpayment
- **Roles & audit**: admin, doctor, nurse, receptionist, accountant, pharmacist, lab. Every read/write of patient data is logged with user, IP and time.

**The research** ([docs/research.md](docs/research.md))

Most no-show projects stop at "the classifier gets X% accuracy". I wanted to know whether the clinic is actually better off. I built a clinic simulator and compared overbooking policies at the same number of patients seen:

- Risk-targeted overbooking cuts mean patient wait by **~14%** and doctor overtime by **~17%** compared with random overbooking (at 14 patients per 16-slot session).
- A model trained with `class_weight="balanced"` ranks patients just as well (same AUC), but its probabilities are inflated. With the same "overbook if risk ≥ 30%" rule it double-books 13.6 slots a session instead of 2.5, and runs over by more than 15 min in 97% of sessions.
- The cost isn't spread evenly. Under the risk rule, 18–29-year-olds land in a shared slot ~3.7× as often as patients over 65.
- Plain logistic regression matched gradient boosting here, so that's what ships.

All numbers come from `python ml_service/scripts/run_experiments.py`. The data is synthetic (explained in the write-up), and there's an adapter for the public Kaggle no-show dataset.

<p align="center"><img src="docs/figures/frontier.png" width="85%" alt="policy frontier"/></p>

## Live demo

[aranya2801.github.io/Hospital-Management-System-master](https://aranya2801.github.io/Hospital-Management-System-master/)

Pick a role on the login screen (every account uses the password `Medcore@2026`). Reception can book and check in patients, the doctor account sees only its own list, the nurse can mark beds clean, and accounts can issue bills and take payments.

GitHub Pages only serves static files, so the demo build (`VITE_DEMO=1`) swaps the HTTP client for an in-browser copy of the API in `frontend/src/demo/`. It has the same routes and rules as the Express backend: the 15-minute slot grid, the overbooking check, status transitions, OPD tokens, GST billing in paise and role checks. No-show risk comes from the shipped logistic regression, with weights exported by `python ml_service/scripts/export_weights.py`. Data is seeded fresh each day and kept in your browser's localStorage; "Reset data" in the banner starts over.

The demo is rebuilt and published to the `gh-pages` branch on every push to `main` (`.github/workflows/pages.yml`).

## Running it

### Local (no Docker, no database install)

The API uses SQLite by default in development.

```bash
# 1. ML service (Python 3.10+)
cd ml_service
pip install -r requirements.txt
python scripts/train.py                 # ~10 s, writes models/noshow.joblib
uvicorn medcore_ml.api:app --port 8001

# 2. API (Node 22+), new terminal
cd backend
npm install
npm run db:seed                         # demo data, prints the login password
npm run dev                             # http://localhost:5000

# 3. Frontend, new terminal
cd frontend
npm install
npm run dev                             # http://localhost:3000
```

Log in as `reception@medcore.local`, `nandini@medcore.local` (doctor), `nurse@medcore.local`, `accounts@medcore.local` or `admin@medcore.local`. The password is printed by the seed script (`Medcore@2026` unless you set `SEED_PASSWORD`).

The ML service is optional. If it isn't running, bookings still work, they just don't get a risk score (and so are never overbooked).

### Docker

```bash
cp .env.example .env        # set DB_PASSWORD, MYSQL_ROOT_PASSWORD, JWT_SECRET
docker compose up -d --build
docker compose exec -e FORCE_SEED=1 backend node src/seed.js   # optional demo data
```

Then open http://localhost:8080. Compose runs MySQL 8, the API, the ML service, and the frontend behind nginx.

## Project layout

```
backend/          Express 5 + Sequelize API (SQLite in dev, MySQL in docker)
  src/routes/       auth, patients, doctors, appointments, wards, billing, analytics
  src/services/     scheduling + overbooking rule, billing maths, ML client
  tests/            Jest + supertest (28 tests)
frontend/         React + Vite, plain CSS
ml_service/       FastAPI service + research code
  medcore_ml/       features, synthetic generator, models, simulator, API
  scripts/          train.py, run_experiments.py, kaggle_adapter.py
  results/          CSVs behind every number in docs/research.md
docs/             research write-up, figures, screenshots
```

## API

All routes are under `/api/v1` and need `Authorization: Bearer <token>`, except login.

| | |
|---|---|
| `POST /auth/login` | returns a JWT. Locks the account for 15 min after 5 failed tries |
| `POST /auth/users` | admin creates staff accounts (there's no public sign-up) |
| `GET/POST /patients`, `GET/PUT/DELETE /patients/:id` | search with `?q=` |
| `GET /patients/:id/history` | appointments + admissions (doctor, nurse) |
| `GET /doctors`, `GET /doctors/:id/slots?date=YYYY-MM-DD` | slots come back as `free` / `overbookable` / `booked` |
| `POST /appointments` | `{PatientId, DoctorId, start}`. Scores risk and decides on overbooking |
| `PATCH /appointments/:id/status` | enforces allowed transitions; can't mark no-show early |
| `GET /wards`, `POST /wards/admissions`, `.../:id/transfer`, `.../:id/discharge` | |
| `POST /bills`, `POST /bills/:id/issue`, `POST /bills/:id/payments` | amounts in paise |
| `GET /analytics/dashboard` | today's counts, occupancy, collections |
| `GET /analytics/no-show-calibration` | predicted vs actual no-show rate, for watching drift after deployment |
| `GET /analytics/audit` | admin only |

ML service: `POST /predict/no-show`, `POST /predict/no-show/batch`, `GET /model/info`.

## Tests

```bash
cd backend && npm test          # API: auth, RBAC, scheduling, overbooking, billing, admissions
cd frontend && npm test
cd ml_service && pytest -q      # features, generator, metrics, simulator, API, Kaggle adapter
```

CI runs all three plus a quick version of the experiment pipeline on every push.

## Known gaps

This is a portfolio/research project, not certified clinical software. Things I know are missing:

- No lab/pharmacy modules yet (the roles exist, the screens don't)
- Room billing uses the rate of the bed at discharge, so transfers between wards aren't split
- Schema is created with `sequelize.sync()`. A real deployment needs migrations
- No encryption at rest beyond what the database/disk provides, and no formal compliance review
- Tokens can't be revoked before they expire (deactivating a user does block them, since the user is re-checked on every request)

## License

MIT, see [LICENSE](LICENSE).
