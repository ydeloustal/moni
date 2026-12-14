import { createRepository } from '@/services/storage/repository';
import { createBudgetStore } from './budgetStore';

/** The platform's storage, shared by the budget store and the account sync state. */
export const repository = createRepository();

/** The single store of the app, bound to the platform's storage. */
export const budgetStore = createBudgetStore(repository);
