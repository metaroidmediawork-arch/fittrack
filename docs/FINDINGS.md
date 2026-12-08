# FitTrack by Grok — Test Findings

**Tester:** Dr. Anjali Mehta persona (clinical nutritionist lens)
**Test date:** 8 December 2026
**Method:** Clean dev copy on localhost:3100, fresh empty DB, NO WhatsApp
token and NO Gemini key (so no real messages sent, no credits spent, no
real patient data touched).

> Yeh app achhi tarah bana hai — auth hashing (scrypt + salt + timingSafeEqual),
> atomic DB writes, careful Asia/Kolkata timezone handling, professional
> WhatsApp message formatting, aur sahi 30-min / max-3 re-reminder logic.
> Niche ke issues isliye hain taaki yeh real patients ke liye safe ho jaaye.

---

## CRITICAL (real-patient use se pehle fix zaroori)

### C1 — Diet plan patient ki body ya medical condition nahi padhta
`server/ai.ts` ka `fallbackDietPlan(patient)` sirf `packageName` use karta
hai. Age, weight, height, veg/non-veg, medical conditions — kuch nahi padha
jata. **Har patient ko same hardcoded 1550 kcal plan milta hai.**

- Maine lactose-intolerant + "no dairy at all" patient banaya.
  Plan me aaya: **Dinner me "Curd" (dahi)** aur breakfast me doodh wali chai.
  `avoidList` = sirf `["Sugary drinks","Deep-fried snacks"]` — lactose ka
  zikr tak nahi.
- Yeh Dr. Anjali ka #1 deal-breaker hai: galat allergy wala plan = safety risk.

**Live DB me bhi yahi:** teeno patients ke plan isi template se bane
(`"AI is not configured"` ×3, `"Curd"` ×3), aur ek **already approved** hai —
matlab ek real patient ko woh plan mil chuka hai jo uski body/condition ke
hisaab se bana hi nahi tha.

**Fix:** Jab tak Gemini key set nahi, ya to (a) fallback ko patient ke
medical conditions / dietary preference padhwa ke dairy/non-veg items hatao
aur calorie target BMR/TDEE se nikaalo, ya (b) bina AI ke plan auto-generate
hi mat karo — doctor ko khaali template do jise woh khud bhare. Approve
karne se pehle allergy-conflict check lagao jo doctor ko rokey.

### C2 — Webhook POST pe koi authenticity check nahi
`POST /api/webhooks/whatsapp` kisi bhi request ko accept kar leta hai —
Meta ka `X-Hub-Signature-256` verify nahi hota. Koi bhi jise tunnel URL
pata chal jaye, patient ke medical record me farji messages / meal replies
inject kar sakta hai. Maine localhost pe bina kisi auth ke ek farji payload
bheja aur woh record me chadh gaya (HTTP 200).

**Fix:** Meta app secret se `X-Hub-Signature-256` HMAC verify karo, aur
jo signature match na kare use reject (403) karo.

### C3 — Patient login pe koi rate limiting / lockout nahi
`POST /api/auth/patient/login` sirf patient code + phone ke last 4 digits
maangta hai. Maine 40 galat attempts bheje — sab allowed, 33ve pe sahi
last-4 pe login ho gaya aur poora patient record khul gaya. Patient codes
bhi sequential hain (`PT-101`, `PT-102`...) to code guess karna trivial hai.
Last-4 me sirf 10,000 combos hote hain.

**Fix:** Per-IP aur per-patient-code rate limiting + thodi der ka lockout
(jaise `express-rate-limit`). Patient codes random/non-sequential banao.
Lamba-term: patient ko ek-baar ka magic link / OTP do, guessable login nahi.

---

## HIGH (galat data ya corruption, jald fix)

### H1 — Patient form galat input chup-chaap maan leta hai
`POST /api/doctor/patients`: age ≤ 0 → 30, height ≤ 0 → 165, weight ≤ 0 → 72,
target ≤ 0 → 64. Upar koi limit hi nahi.
Maine `age=-5, heightCm=900, weight=0` bheja — accept ho gaya,
height **900 cm** store ho gayi, baaki chup-chaap default ban gaye.
Doctor ko plausible number dikhta hai, typo ka pata nahi chalta, aur poora
plan inhi galat numbers pe banta hai.

**Fix:** Server pe range validation — out-of-range pe clear error do, default
mat karo. (Maine `nutritionist-app/src/domain/nutrition.ts` me yeh validation
+ tests pehle hi likh diye hain; wahi rules yahan port ho sakte hain.)

### H2 — Patient code delete pe duplicate ban jata hai
`nextNum = 101 + store.patients.length`. Ek patient delete karo to agli baar
wahi code dobara ban jayega → do patient ek hi code pe.

**Fix:** Monotonic counter DB me store karo, ya random suffix.

### H3 — Same phone wale do patients ke replies mix ho jaate hain
`inboundWhatsApp.ts` incoming message ko `patients.find()` (pehla match) se
jodta hai. Live DB me PT-102 aur PT-103 ka phone same hai — to ek patient ke
WhatsApp replies/photos dusre ke record me chale jaayenge. README isse sirf
"duplicate cleanup" kehta hai, par yeh chup-chaap records corrupt karta hai.

**Fix:** Ek phone = ek active patient enforce karo (create pe check), ya
inbound ko aise map karo jisme ambiguity na ho.

---

## MEDIUM

- **M1 — Server `0.0.0.0` pe listen karta hai:** poore WiFi/LAN se app
  reachable hai. Laptop + tunnel setup me LAN ka koi aur `/api/...` hit
  kar sakta hai. Localhost (`127.0.0.1`) pe bind karo, bahar sirf tunnel se.
- **M2 — Doctor password minimum sirf 4 chars:** medical records wale account
  ke liye bahut kamzor. Minimum 10+ karo, aam passwords block karo.
- **M3 — Data ek local JSON file me:** README khud kehta hai real DB chahiye.
  Real patients se pehle proper database (aur encrypted backups) lao.
- **M4 — Plan macros target se match nahi:** fallback me 67g protein +
  212g carbs + 40g fat = 1476 kcal, par target 1550 likha hai. Numbers
  consistent hone chahiye.

---

## Theek kaam kar raha (verified)

- Admin / doctor / patient auth flows, session tokens
- Role-based access (doctor sirf apne patients dekhta hai)
- Meal reminder message formatting (structured, professional)
- 30-min re-reminder, max 3 per meal per day
- Timezone (Asia/Kolkata), atomic DB writes
- `tsc --noEmit` clean, WhatsApp/Gemini keys ke bina app safely chalta hai

---

## Sabse pehle kya (priority order)

1. **C1** — allergy/condition-aware plan + approve-time safety check
   (abhi real risk: approved plan me dairy ja chuka)
2. **C2** — webhook signature verification
3. **C3 + H1 + H3** — rate limiting, input validation, duplicate-phone guard
4. Baaki HIGH, phir MEDIUM
