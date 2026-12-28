/** The repair history (issue #627): a fix's original failing pages, and what later checks say of them. */
export {
  addressList,
  byByteOrder,
  MAX_ADDRESS_LENGTH,
  MAX_ORIGINALS,
  originalsList,
} from './addresses.js';
export {
  builtHistory,
  type AffectedAddresses,
  type BuiltHistory,
  type OriginalsGeneration,
  type OriginalsRecheck,
} from './build.js';
export {
  everyOriginalPassed,
  partitionOriginals,
  type Observation,
  type OriginalStatus,
  type Partition,
  type PartitionInput,
  type RecheckLists,
  type RepairState,
} from './partition.js';
export { RULE_VERSIONS } from './rule-versions.js';
