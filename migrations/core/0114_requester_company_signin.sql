CREATE TABLE penny_requester_company_signin (
 singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
 login_url TEXT NOT NULL
);

CREATE TABLE penny_requester_company_states (
 state_hash TEXT PRIMARY KEY,
 challenge TEXT NOT NULL,
 return_path TEXT NOT NULL,
 expires_at TEXT NOT NULL
);
