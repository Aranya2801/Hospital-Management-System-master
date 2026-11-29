# Risk-aware overbooking for OPD clinics

*Does a no-show prediction model actually help a clinic, and what goes wrong if the model isn't calibrated?*

Aranya Ghosh. Part of the MedCore HMS project. Everything here is reproducible with

```bash
cd ml_service
pip install -r requirements-dev.txt
python scripts/run_experiments.py     # ~1 min, writes results/ and docs/figures/
```

---

## 1. Motivation

Outpatient no-shows are a common problem, and the rate varies a lot between clinics and countries. Every empty 15-minute slot is doctor time nobody gets, while the waiting list for that doctor stays long. The usual fix is *overbooking*: book a second patient into some slots and hope one of them doesn't come.

Overbooking blindly has an obvious cost. When both patients show up, someone waits and the doctor runs late. The idea behind a no-show model is to overbook only the slots that are likely to be empty anyway.

Lots of student projects (including the first version of this repo) stop at "we trained a classifier, accuracy = X%". That number doesn't say whether the clinic is better off. So the question I wanted to answer is the operational one:

> At the same number of patients seen, does risk-targeted overbooking give shorter waits and less overtime than random overbooking? And how much does it matter that the probabilities are calibrated, not just well-ranked?

## 2. Setup

### 2.1 Data

I don't have access to a hospital's appointment log, and wouldn't be allowed to publish it if I did. So the main experiments use a **synthetic generator** (`ml_service/medcore_ml/synth.py`). It's written so that the *direction* of each effect matches what's commonly reported for no-shows:

| factor | effect in the generator |
|---|---|
| lead time (days between booking and visit) | strongest effect, log-shaped, extra bump past 30 days |
| past no-shows | via a hidden per-patient propensity that drives both history and today |
| SMS reminder | lowers risk, but **only if lead time ≥ 2 days** (reminder goes out the day before) |
| age | 18–29 highest, children and 65+ lowest |
| day / time | Saturday, Friday and Monday a bit worse; early-morning and post-lunch slots a bit worse |

The magnitudes are my choices, not estimates from real data. Base no-show rate comes out at ~19.5%. The hidden propensity also puts a ceiling on how well any model can do; I report the "oracle" that knows the true probability as an upper bound.

For a real-data check, `scripts/kaggle_adapter.py` maps the public Kaggle *Medical Appointment No Shows* dataset (Brazil, 2016, ~110k rows) to the same features. I haven't committed results on it because the CSV isn't redistributed here. See section 6 for the quirks I already know about.

### 2.2 Models

All models see the same 8 raw fields (`features.py` → 26 engineered columns):

- **history_rate**: patient's own smoothed past no-show rate (what many clinics eyeball)
- **logreg**: standardised logistic regression
- **gbm**: sklearn `HistGradientBoostingClassifier`
- **gbm_balanced**: same, with `class_weight="balanced"` (the usual "imbalanced data" reflex)
- **gbm_isotonic**: gbm + isotonic calibration (5-fold)

5 independent datasets of 80k appointments, 70/30 split each. Mean ± sd over the 5 runs.

### 2.3 Clinic simulator

`medcore_ml/simulate.py`: one doctor, 16 slots × 15 min. Service time is lognormal, mean 13 min, CV 0.4. Patients who show are punctual. First come, first served. The doctor finishes everyone, so a late finish is overtime.

Every slot is booked. A policy looks at the predicted risk of each booked patient and picks slots to add a second patient to. Patients (and whether they really showed up) are sampled from the held-out test set, so the simulation uses real model errors, not idealised ones. 4000 sessions per setting.

Policies:
- **random**: each slot overbooked with probability *r* (risk-blind)
- **threshold**: overbook every slot whose patient has predicted risk ≥ τ
- **expected_load**: overbook a slot if the expected number of arrivals would get closer to 1 (no tuning)

To compare policies fairly I sweep each one's parameter and **interpolate at matched throughput** (patients seen per session). For threshold policies, τ is set from quantiles of each model's own scores so that all models are compared at the same share of flagged slots.

## 3. Results

### 3.1 Prediction

| model | AUC | Brier | ECE | recall@top 20% |
|---|---|---|---|---|
| history_rate | 0.596 ± 0.007 | 0.157 | 0.049 | 0.298 |
| logreg | **0.686 ± 0.005** | **0.144** | 0.006 | **0.381** |
| gbm | 0.681 ± 0.004 | 0.145 | 0.005 | 0.374 |
| gbm_isotonic | 0.682 ± 0.004 | 0.145 | 0.005 | 0.376 |
| gbm_balanced | 0.681 ± 0.005 | 0.221 | **0.270** | 0.375 |
| *oracle (true p)* | *0.765* | *0.132* | *0.005* | *0.465* |

(`ml_service/results/model_scores_summary.csv`)

- Logistic regression is as good as or slightly better than gradient boosting here. The features already encode the non-linear parts (log lead time, age bands, the SMS × lead interaction), so the trees have nothing left to find. I ship logreg: it's calibrated out of the box and its coefficients are readable.
- Using only the patient's own history is much worse (AUC 0.60). Most patients have short histories, and a quarter are new.
- AUC 0.69 against an oracle of 0.76 sounds weak, but the gap is the hidden per-patient factor, which no model can see. Chasing the last few AUC points isn't where the value is anyway (see 3.2).
- `class_weight="balanced"` doesn't change ranking at all (same AUC), but it destroys calibration (ECE 0.27). Figure 1.

![reliability](figures/reliability.png)

*Figure 1. Reliability on a held-out set. The balanced model says "60%" for groups that no-show about 25% of the time.*

### 3.2 Risk-targeted vs random overbooking

![frontier](figures/frontier.png)

*Figure 2. Each curve is one policy family swept from "no overbooking" (left) to aggressive (right). Lower is better at any given throughput.*

At matched throughput (`results/matched_wait.csv`, `matched_overtime.csv`):

| patients seen / session | mean wait (min): random → logreg threshold | overtime (min): random → logreg threshold |
|---|---|---|
| 13.5 | 3.35 → 2.95 (−12%) | 3.70 → 3.26 (−12%) |
| 14.0 | 4.47 → 3.84 (**−14%**) | 4.82 → 4.01 (**−17%**) |
| 14.5 | 5.70 → 4.87 (−15%) | 6.37 → 5.33 (−16%) |
| 15.0 | 7.18 → 6.12 (−15%) | 7.80 → 6.90 (−12%) |

With no overbooking a session sees 12.9 patients (2.0 min mean wait, 2.5 min overtime). So the model buys roughly a 12–17% reduction in congestion for the same extra access. The oracle gets about −21% wait / −18% overtime at 14 patients, so a better model would help, but not dramatically.

The parameter-free `expected_load` rule lands right on the logreg threshold curve (the star in Fig. 2). It's a reasonable default if you don't want to tune τ.

### 3.3 Why calibration matters even though ranking is what drives Fig. 2

In Fig. 2 the balanced GBM is almost as good as logreg. That's because τ was re-tuned per model by quantile, and the ranking is the same. But nobody tunes τ by quantile in a real hospital. Someone sets "overbook if risk ≥ 30%" in a config file. Here's what τ = 0.3 means for each model (`results/threshold_meaning.csv`, `fixed_tau.csv`):

| model | share of slots flagged at τ=0.3 | actual no-show rate in flagged slots | overbooks / session | overtime (min) | sessions > 15 min overtime |
|---|---|---|---|---|---|
| logreg | 15.6% | 38% | 2.5 | 7.2 | 19% |
| gbm_isotonic | 15.7% | 37% | 2.5 | 6.9 | 16% |
| gbm_balanced | 85.2% | 21% | **13.6** | **77.5** | **97%** |
| no overbooking | – | – | 0 | 2.5 | 4% |

Same AUC, same number in the config, and the uncalibrated model wrecks the clinic. **If a probability is used as a threshold in a policy, calibration isn't optional.** That's why the backend stores the model version with every prediction, and why `GET /api/v1/analytics/no-show-calibration` exists: it bins real outcomes against stored predictions so drift shows up after deployment.

### 3.4 Who pays for it?

Risk-targeting concentrates the overbooked slots, and so the extra waiting, on whoever the model scores as risky (`results/exposure_by_age.csv`). Share of each age group's appointments that end up sharing a slot:

| age | random (r = 0.12) | threshold τ = 0.3 |
|---|---|---|
| 0–17 | 11.9% | 10.0% |
| 18–29 | 11.8% | **30.9%** |
| 30–44 | 12.0% | 17.5% |
| 45–64 | 12.0% | 11.8% |
| 65+ | 11.8% | 8.4% |

Under random overbooking everyone shares the cost equally. Under the threshold rule a 22-year-old is ~3.7× as likely as a 70-year-old to land in a double-booked slot. In this simulation, patients in an overbooked slot wait about twice as long on average (9.4 vs 4.7 min). Age is just the variable I looked at. In real data the same thing would likely show up along lines like distance from hospital or type of job, which correlate with no-shows for reasons that aren't the patient's fault.

I don't think this rules the method out. The alternative is the same doctor time going unused. But it's a choice a hospital should make knowingly. Two mitigations that are easy to add: cap overbooks per patient over time, or move the extra patient rather than the risky one when both arrive.

### 3.5 Sensitivity

The benefit depends heavily on how variable consultation times are (`results/sensitivity.csv`, matched at 14 patients/session):

| service CV | wait reduction | overtime reduction |
|---|---|---|
| 0.2 | 26–31% | 18–21% |
| 0.4 | 18–22% | 10% |
| 0.6 | 14–17% | 5–8% |

(ranges are over mean service time 12/13/14 min). When consultations are very unpredictable, queueing noise swamps the scheduling decision and the model matters less. The direction never flips.

## 4. What this changed in the system

- The API calls the ML service on every booking and stores `noShowRisk` and `riskModelVersion`. If the ML service is down or slow (> 0.8 s), the booking still goes through with a null risk.
- A slot can take a second patient only if the patient already in it has risk ≥ `OVERBOOK_MIN_RISK` (default 0.3, from 3.3), and the doctor's daily overbook cap isn't used up. Null risk → no overbook. We don't guess.
- The slot picker shows overbookable slots in amber, so the receptionist sees it as a choice, not a silent default.

## 5. Limitations

- **Synthetic data.** The *direction* of each effect is grounded; the *size* of every number above is a property of my generator. The relative findings (calibration matters at a fixed τ, targeting beats random, cost lands on high-risk groups) should hold more generally. The exact percentages won't.
- Punctual patients, no walk-ins, no same-day cancellations, one doctor. All of these would add noise and probably shrink the gain, as in 3.5.
- The overbooked patient is placed in the same slot. Smarter placement (e.g. end of session) isn't explored.
- No prospective evaluation. The calibration endpoint is there so that would be possible.

## 6. Notes for running on the Kaggle data

`python scripts/train.py --kaggle KaggleV2-May-2016.csv`

- `AppointmentDay` has no time, so `hour` is constant and those features are dead.
- In that dataset SMS appears to go out only for bookings made a few days in advance, so a naive model learns "SMS → more no-shows" (it's really lead time). `sms_effective` only counts a reminder when lead ≥ 2, which mostly removes the artefact. Worth checking the coefficient after training.
- Some rows have `ScheduledDay` after `AppointmentDay`. Up to one day is treated as same-day; more is dropped.
- History is limited to the dataset window (~6 weeks), so `prev_appointments` is small for everyone.

## 7. Files

| what | where |
|---|---|
| generator | `ml_service/medcore_ml/synth.py` |
| features | `ml_service/medcore_ml/features.py` (mirrored in `backend/src/services/mlClient.js`) |
| models + metrics | `ml_service/medcore_ml/model.py` |
| simulator + policies | `ml_service/medcore_ml/simulate.py` |
| experiments | `ml_service/scripts/run_experiments.py` |
| raw results | `ml_service/results/*.csv` |
| overbooking rule in production | `backend/src/services/scheduling.js` → `checkBooking` |
