import { syncedValues } from '../../connect/syncedValues'

/** On unless the profile switched it off */
export const useKeepHistory = () => syncedValues.useSyncedValue('movies.history') !== 'off'
export const setKeepHistory = (keep: boolean) => syncedValues.set('movies.history', keep ? 'on' : 'off')
