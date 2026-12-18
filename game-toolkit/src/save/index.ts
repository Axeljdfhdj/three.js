export { SaveManager, checksum, type Saveable, type SaveEnvelope, type SlotInfo, type Migration, type SaveManagerOptions, type SaveEvents } from './SaveManager.ts';
export { MemoryBackend, LocalStorageBackend, IndexedDBBackend, createDefaultBackend, type StorageBackend } from './backends.ts';
