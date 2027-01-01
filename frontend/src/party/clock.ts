/** The server's time as this device knows it, shared by everything in a party */
import { createServerClock } from '../sync/serverClock'

export const partyClock = createServerClock()
