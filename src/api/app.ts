import express, { type NextFunction, type Request, type Response } from "express";
import { AuthError, AuthService, bearerToken } from "../modules/auth/auth.service.js";
import type { Database } from "../database/types.js";
import { WalletError, WalletService } from "../modules/wallet/wallet.service.js";

/** Identifies a JSON value that is a positive, safely representable paise amount. */
function validAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

/** Trims a non-empty customer ID, or returns undefined when it is invalid. */
function requiredCustomerId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const customerId = value.trim();
  return customerId === "" ? undefined : customerId;
}

/** Creates the HTTP application backed by the provided wallet database. */
export function createApp(db: Database) {
  const app = express();
  const auth = new AuthService(db);
  const wallet = new WalletService(db);
  app.use(express.json());

  /** Authenticates the request and returns the customer who owns it. */
  async function authenticatedCustomer(req: Request): Promise<string> {
    const authKey = bearerToken(req.get("authorization"));
    if (!authKey) throw new AuthError("UNAUTHORIZED", "Authorization: Bearer <authKey> is required");
    return auth.authenticate(authKey);
  }

  /** Registers a customer and returns their one-time bearer key. */
  async function createCustomerHandler(req: Request, res: Response, next: NextFunction) {
    try {
      const customerId = requiredCustomerId(req.body?.customerId);
      if (!customerId) return res.status(400).json({ error: "customerId is required" });
      const session = await auth.createCustomer(customerId);
      return res.status(201).json({ customerId, authKey: session.authKey, expiresAt: session.expiresAt });
    } catch (error) {
      next(error);
    }
  }

  /** Rotates a current bearer key and returns its replacement. */
  async function refreshAuthHandler(req: Request, res: Response, next: NextFunction) {
    try {
      const authKey = bearerToken(req.get("authorization"));
      if (!authKey) throw new AuthError("UNAUTHORIZED", "Authorization: Bearer <authKey> is required");
      const session = await auth.refresh(authKey);
      return res.json({ authKey: session.authKey, expiresAt: session.expiresAt });
    } catch (error) {
      next(error);
    }
  }

  /** Creates a zero-balance account for the authenticated customer. */
  async function createAccountHandler(req: Request, res: Response, next: NextFunction) {
    try {
      const customerId = await authenticatedCustomer(req);
      return res.status(201).json(await wallet.createAccount(customerId));
    } catch (error) {
      next(error);
    }
  }

  /** Reads the current balance for an account. */
  async function getBalanceHandler(req: Request, res: Response, next: NextFunction) {
    try {
      const accountId = req.params.id;
      if (typeof accountId !== "string") return res.status(400).json({ error: "account ID must be a string" });
      const customerId = await authenticatedCustomer(req);
      const account = await wallet.getAccount(customerId, accountId);
      return res.json({ accountId: account.id, balancePaise: account.balancePaise });
    } catch (error) {
      next(error);
    }
  }

  /** Deposits a positive paise amount into an account. */
  async function depositHandler(req: Request, res: Response, next: NextFunction) {
    try {
      const accountId = req.params.id;
      if (typeof accountId !== "string") return res.status(400).json({ error: "account ID must be a string" });
      if (!validAmount(req.body?.amountPaise)) {
        return res.status(400).json({ error: "amountPaise must be a positive safe integer" });
      }
      const customerId = await authenticatedCustomer(req);
      return res.json(await wallet.deposit(customerId, accountId, req.body.amountPaise));
    } catch (error) {
      next(error);
    }
  }

  /** Transfers a positive paise amount between two accounts. */
  async function transferHandler(req: Request, res: Response, next: NextFunction) {
    try {
      const { fromAccountId, toAccountId, amountPaise } = req.body ?? {};
      if (typeof fromAccountId !== "string" || typeof toAccountId !== "string" || !validAmount(amountPaise)) {
        return res.status(400).json({ error: "fromAccountId, toAccountId, and a positive integer amountPaise are required" });
      }
      const customerId = await authenticatedCustomer(req);
      await wallet.transfer(customerId, fromAccountId, toAccountId, amountPaise);
      return res.status(201).json({ fromAccountId, toAccountId, amountPaise });
    } catch (error) {
      next(error);
    }
  }

  /** Maps expected wallet errors to public HTTP responses. */
  function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction) {
    if (error instanceof AuthError) {
      const status = error.code === "CUSTOMER_EXISTS" ? 409 : 401;
      return res.status(status).json({ error: error.message, code: error.code });
    }
    if (error instanceof WalletError) {
      const status = error.code === "INSUFFICIENT_FUNDS" ? 422 : error.code === "ACCOUNT_NOT_FOUND" ? 404 : 400;
      return res.status(status).json({ error: error.message, code: error.code });
    }
    return res.status(500).json({ error: "Internal server error" });
  }

  app.post("/customers", createCustomerHandler);
  app.post("/auth/refresh", refreshAuthHandler);
  app.post("/accounts", createAccountHandler);
  app.get("/accounts/:id/balance", getBalanceHandler);
  app.post("/accounts/:id/deposits", depositHandler);
  app.post("/transfers", transferHandler);
  app.use(errorHandler);
  return app;
}
