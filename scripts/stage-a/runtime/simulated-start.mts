import { counters } from "./probe-counters.mts";

// Module evaluation itself represents startup. A premature static import is observable
// even if no start function is subsequently called. No real I/O is performed.
counters.startupImports++;
counters.logExports++;
counters.pools++;
counters.queueConnections++;
counters.consumers++;
counters.listening++;
counters.modelClients++;
counters.externalCalls++;
