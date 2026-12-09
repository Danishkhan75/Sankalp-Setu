SankalpSetu
A community-aid platform for crowdfunding, medical support, blood
donation, and doctor consultations in India.

SankalpSetu brings donors, beneficiaries, NGOs, doctors, hospitals, and
blood banks together through campaign management, donation tracking,
verification workflows, and support services.
Project status: This README summarizes the capabilities and
architecture documented in this repository. Verify registrations,
provider integrations, approvals, and compliance claims before
presenting them as independently certified or production-ready.

Table of Contents
- Overview
- Features
- User Roles
- Platform Workflow
- Architecture
- Technology Stack
- Database
- API Overview
- Getting Started
- Environment Variables
- Commands
- Deployment
- Security
- Testing
- Project Structure
- Roadmap
Overview
SankalpSetu is designed to make community support easier to discover,
coordinate, and track. It combines crowdfunding campaigns, medical
support, blood donation coordination, NGO partnerships, donation
records, receipts, and administrative review in one platform.

The repository currently documents a React/Vite frontend, a
Next.js App Router API layer, and a legacy Express service that
remains necessary for routes not yet migrated to Next.js.
Features
Campaigns and support models
Campaigns describe a beneficiary's need, target amount, progress, and
support policy. The documented models are:
1. Pure donation: no repayment expected.
2. Divided social return: principal is returned in monthly or
   yearly instalments without interest.
3. Partial return: part of the contribution is a grant and the
   remainder is returned over an agreed period.
Terms must be clearly disclosed and reviewed before enabling real-money
transactions.
Identity and campaign verification
The documented workflow includes government-ID upload and server-side
image/PDF inspection using Gemini Vision/OCR. A verification endpoint
issues a token used in campaign submission.

Note: OCR and format checks alone are not authoritative identity
verification. Only claim government verification when an approved
official process or provider confirms it.
Medical and doctor support
The platform includes doctor listing and a verification workflow
referencing the National Medical Commission Indian Medical Register and
state medical council registries. Consultation-related workflows are
also documented.

AI-generated medical information is informational and must not replace a
qualified clinician or emergency care.
Multimodal AI assistant
Documented capabilities include platform guidance, medical/public-health
information, live search enrichment, document/image attachments,
speech-to-text, and OCR-oriented workflows. Availability depends on
configured providers and credentials.
NGO partner hub
NGO-facing workflows support partner information, campaign coordination,
and institutional fundraising visibility. Verify partner credentials
before representing an organization as officially verified.
Donations, payments, and receipts
The payment workflow is documented around Razorpay order creation,
server-side payment verification, webhook handling, and donation ledger
updates. Exports include PDF, Excel, and printable HTML.

Live payments require valid merchant credentials, webhook configuration,
production testing, and compliance review.
Admin dashboard
Administrative workflows include campaign moderation, user and
organization management, audit records, donation/refund operations, and
archive/restore functionality.
Exports
- PDF receipts and reports using jspdf and jspdf-autotable.
- Excel exports using xlsx / SheetJS.
- Printable HTML.
- Consolidated annual donation statements, subject to eligibility and
  correct tax configuration.
User Roles
  Role                                Responsibilities
  Admin                           Platform oversight, moderation,
user/organization management, audit
review

  Donor                           Discover campaigns, contribute,
track donations, access receipts

  NGO Partner                     Coordinate organization campaigns
and partner activities

  Doctor                          Manage doctor profile and
consultation workflows
Hospital / Blood Bank           Coordinate blood availability and
hospital-related support
Protected actions must be authorized on the server. Hiding a button in
the UI is not access control.
Platform Workflow
```mermaid
flowchart TD
    A[Visitor opens SankalpSetu] --> B[Explore campaigns and support services]
    B --> C{Choose an action}
    C --> D[Sign up or sign in]
    D --> E[Server authenticates user and checks role]
    E --> F{Select workflow}
    F --> G[Create or review campaign]
    F --> H[Make a donation]
    F --> I[Find doctor or blood support]
    G --> J[Verification and admin review]
    H --> K[Payment provider verification]
    I --> L[Consultation or coordination]
    J --> M[Campaign status and updates]
    K --> N[Donation ledger and receipt]
    L --> O[Service record]
    M --> P[User dashboard]
    N --> P
    O --> P
```
Donation lifecycle
```mermaid
sequenceDiagram
    actor Donor
    participant UI as React Frontend
    participant API as Backend API
    participant Pay as Payment Provider
    participant DB as PostgreSQL

    Donor->>UI: Select campaign and amount
    UI->>API: Request payment order
    API->>Pay: Create order
    Pay-->>API: Return order details
    API-->>UI: Return checkout details
    Donor->>Pay: Complete payment
    Pay-->>UI: Payment result
    UI->>API: Submit payment proof
    API->>API: Verify amount, currency and signature
    API->>DB: Record verified donation
    API-->>UI: Return donation status
```
A donation should only be marked successful after server-side
verification. A frontend success message is not proof of payment.
Architecture
System architecture
```mermaid
flowchart TB
    User[Visitors and signed-in users] --> Browser[Web browser]
    Browser --> Frontend[React 19 + TypeScript + Vite]
    Frontend --> Next[Next.js App Router API handlers]
    Frontend --> Express[Legacy Express API]
    Next --> ORM[Drizzle ORM / repository]
    Express --> ORM
    ORM --> DB[(PostgreSQL)]
    Next --> Bridge[LEGACY_API_URL forwarding]
    Bridge --> Express
    Next --> AI[Google Gemini services]
    Express --> AI
    Next --> Payment[Razorpay]
    Express --> Payment
    Express --> Registry[NMC / State Council sources]
    AI --> Search[External search and knowledge sources]
```
Backend migration status
- React/Vite remains the primary frontend.
- Native Next.js API handlers implement a subset of routes.
- Legacy Express still handles important routes that have not been
  migrated.
- LEGACY_API_URL forwards supported, unported requests to Express.
- The Vite development server proxies /api and /auth to the local
  backend.
- The Express service should not be removed until remaining routes and
  shared state have native implementations and parity tests.
Production deployment topology
```mermaid
flowchart LR
    Client[User browser] --> Web[Frontend hosting]
    Web --> NextAPI[Next.js API deployment]
    Web --> LegacyAPI[Express API deployment]
    NextAPI --> DB[(Hosted PostgreSQL)]
    LegacyAPI --> DB
    NextAPI --> Providers[AI and payment providers]
    LegacyAPI --> Providers
```
A Vercel deployment of the Next.js application does not
automatically deploy a separate Express process or make a PostgreSQL
database running on a personal laptop publicly accessible. Deploy
required services separately and configure their production URLs.
Technology Stack
  Layer                   Technology              Purpose
  Frontend                React 19, TypeScript,   User interface and
Vite                    dashboards

  Styling                 Tailwind CSS 4          Responsive styling

  Backend/API             Node.js, Next.js App    Native API handlers and
Router, TypeScript      server workflows

  Legacy backend          Express                 Existing API routes and
WebSocket-dependent
functionality during
migration

  Database                PostgreSQL              Persistent application
data

  ORM                     Drizzle ORM             Database schema and
queries

  AI and vision           Google Gen AI SDK /     OCR, assistant,
Gemini                  transcription, image
workflows

  Payments                Razorpay                Payment orders and
verification

  Authentication          Firebase integration    Authentication
and server-side auth    workflows
utilities               

  Exports                 jsPDF, jsPDF-AutoTable, PDF and spreadsheet
SheetJS                 exports
Testing                 Node.js node:test,    Unit and browser
Playwright CLI          verification
Confirm exact dependency versions in package.json and the lockfile.
Database
The documented schema is in src/db/schema.ts.
  Table                               Purpose
  users                             User identity, email, role,
creation time

  organizations                     NGO/organization details and
verification status

  campaigns                         Campaign details, target, progress,
status, support policy

  donations                         Donor, amount, payment status,
receipt references

  campaign_updates                  Campaign progress updates and media
references
audit_logs                        Administrative and
security-relevant activity
The repository also documents repayment-plan and admin recycle-bin
functionality. Check the current schema and migrations before relying on
specific fields in production.
API Overview
The following routes are documented in the project. Actual availability
depends on whether each route is implemented in Next.js or still
requires Express.
  Method                  Endpoint                        Purpose
  GET                   /api/campaigns                List campaigns

  GET                   /api/campaigns/:slug          Campaign details

  GET                   /api/campaigns/:id/stats      Campaign statistics

  POST                  /api/campaigns                Create campaign / aid
request

  GET                   /api/doctors                  List doctors

  POST                  /api/doctors/verify-nmc       Doctor verification
workflow

  GET                   /api/blood-donations          List blood donation
records

  GET                   /api/auth/me                  Current user

  POST                  /api/auth/login               Sign in

  POST                  /api/auth/signup              Sign up

  POST                  /api/auth/logout              Sign out

  GET                   /api/rbac/policy              Role policy

  GET / POST          /api/donations                Read or create donation
records

  POST                  /api/donations/create-order   Create payment order

  POST                  /api/payments/webhook         Payment webhook

  POST                  /api/chatbot                  AI assistant

  POST                  /api/chatbot/transcribe       Audio transcription
POST                  /api/verify/government-id     ID document inspection
workflow
Some routes remain Express-only. The Next.js bridge returns 501 for
unported routes when LEGACY_API_URL is not configured. Check the route
handlers and server configuration before deployment.
Getting Started
Prerequisites
- Node.js version compatible with the repository.
- npm.
- PostgreSQL for persistent database use.
- Provider accounts and credentials for the features you enable.
1. Clone the repository
git clone https://github.com/Danishkhan75/Sankalp-Setu.git
cd Sankalp-Setu
2. Install dependencies
npm install
3. Configure environment
cp .env.example .env
On Windows PowerShell:
Copy-Item .env.example .env
Add values required by your enabled services. Never commit .env.
4. Start the integrated development server
npm run dev
5. Or run services separately
In separate terminals:
npm run backend:dev
npm run frontend:dev
If Next.js must forward unported routes to legacy Express, set
LEGACY_API_URL to the Express server's reachable address and port.
Environment Variables
Exact names depend on what the current code reads. The project
documentation references:
  Variable                            Purpose
  SQL_HOST, SQL_USER,             SQL connection fields used by the
SQL_DB_NAME                       documented database configuration

  LEGACY_API_URL                    Express URL for forwarding unported
routes

  JWT_SECRET                        Server-side token signing secret

  ADMIN_LOGIN_PASSWORD              Admin login configuration, if used
by the current auth flow

  PAYMENT_WEBHOOK_SECRET            Payment webhook verification

  RAZORPAY_KEY_ID                   Razorpay server configuration

  RAZORPAY_KEY_SECRET               Razorpay server secret

  VITE_FIREBASE_*                   Firebase browser configuration

  VITE_GOOGLE_CLIENT_ID             Google sign-in client configuration
Gemini / Google AI key              Server-side AI features; use the
exact variable name referenced in
code
Security rules
- Never commit secrets, private keys, database passwords, or
  service-account JSON.
- Never expose server secrets through VITE_* variables.
- Use VITE_* only for values intentionally exposed to the browser.
- Configure production variables in the hosting provider's environment
  settings.
- Rotate credentials that may have been committed or exposed.
- Use separate development and production credentials.
Commands
  Command                     Description
  npm run dev               Integrated development server
npm run frontend:dev      Vite frontend
npm run backend:dev       Next.js backend
npm run legacy:dev        Legacy Express server
npm run build             Vite frontend build
npm run backend:build     Next.js build
npm run backend:start     Start Next.js backend in production mode
npm run lint              Configured type-generation and TypeScript checks
npm run db:migrate-auth   Apply documented auth migrations

Check package.json if scripts have changed.
Deployment
Frontend
The repository's primary UI is React/Vite. A Vite deployment typically
uses:
- Build command: npm run build
- Output directory: dist
If the Next.js wrapper route in src/app is intentionally used to serve
the React application, verify that the Next.js build imports the global
CSS and that Tailwind/PostCSS is configured for Next.js. The Vite
Tailwind plugin is not automatically executed by next build.
Next.js API
The documented package script is:
npm run backend:build
This maps to next build.
Express API
The legacy Express API is a separate service/process. Deploy it to a
Node.js hosting environment that supports the required server and
WebSocket functionality. Configure LEGACY_API_URL in the Next.js
environment to point to that deployed service.
Database
Do not use a PostgreSQL server running only on a personal laptop as the
production database. Use a hosted PostgreSQL service, apply the required
migrations, and configure credentials and network access securely.
Production checklist
- Confirm every frontend API request reaches the correct deployed
  backend.
- Verify all required Express routes are available.
- Configure CORS, cookies, trusted origins, and HTTPS.
- Configure payment webhooks and verify signatures server-side.
- Test sign-up, sign-in, campaign creation, donations, refunds,
  receipts, and admin permissions.
- Confirm database backups, monitoring, and error logging.
- Complete security and compliance reviews before accepting real users
  or payments.
Security
- Enforce authorization on the server for every protected route.
- Validate and sanitize user input.
- Verify payment signatures and webhook events server-side.
- Restrict access to identity documents and medical information.
- Avoid logging passwords, tokens, payment secrets, or sensitive
  personal data.
- Use rate limits and abuse protection for authentication, uploads,
  and AI endpoints.
- Apply least-privilege access to database and provider credentials.
- Obtain appropriate consent before processing identity, health, or
  payment data.
- Do not treat AI OCR output as authoritative identity verification.
Testing
Example unit test:
npx tsx --test src/utils/donationLogic.test.ts
Run configured checks and builds:
npm run lint
npm run build
npm run backend:build
Use a non-production database and payment-provider test credentials for
integration testing.
Project Structure
Sankalp-Setu/
├── src/
│   ├── app/                 # Next.js App Router pages and API routes
│   ├── backend/             # Backend server code
│   ├── components/          # React UI components
│   ├── db/                  # Drizzle schema and database access
│   ├── utils/               # Shared utilities and tests
│   ├── App.tsx              # Main React application
│   ├── main.tsx             # Vite frontend entry point
│   └── index.css            # Global styles and Tailwind import
├── scripts/                 # Database and admin scripts
├── server.ts                # Integrated / legacy server entry
├── vite.config.ts           # Vite and development proxy configuration
├── next.config.mjs          # Next.js configuration
├── package.json             # Scripts and dependencies
└── README.md
The exact directory contents may evolve; use the repository as the
source of truth.
Roadmap
- Complete migration of remaining Express endpoints to Next.js with
  route-parity tests.
- Add end-to-end tests for each user role and critical payment
  journeys.
- Add structured logs, metrics, tracing, and alerting.
- Add automated database backups and tested recovery procedures.
- Strengthen document access controls, retention policies, and consent
  workflows.
- Add CI checks for linting, tests, and builds.
- Document API request/response schemas with OpenAPI.
- Create operational runbooks for payment failures, verification
  failures, and service outages.
Contributing
1. Create a feature branch.
2. Make a focused change.
3. Run relevant tests and builds.
4. Update documentation when behavior or configuration changes.
5. Open a pull request with a clear description and test notes.
License
No license information was provided. Add a LICENSE file and update
this section before permitting reuse or redistribution.
Maintainer: Danish Khan
Repository:
Danishkhan75/Sankalp-Setu
