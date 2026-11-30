import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface NoteFolder {
  id: string;
  name: string;
  createdAt: number;
}

export interface NoteItem {
  id: string;
  folderId: string | null;
  name: string;
  amount: number;
  startDate: number;
  durationType: 'days' | 'months' | 'years';
  duration: number;
  endDate: number;
  reminderDate: number;
  createdAt: number;
  isGiven?: boolean;
  autoRenew?: boolean;
  autoRenewType?: 'same' | 'custom_days' | 'compound';
  autoRenewDays?: number;
  autoRenewRate?: number;
  renewalCount?: number;
  originalStartDate?: number;
  lastRenewedAt?: number;
  previousAmount?: number;
  previousEndDate?: number;
}

interface NoteState {
  folders: NoteFolder[];
  notes: NoteItem[];
  addFolder: (name: string) => string;
  deleteFolder: (id: string) => void;
  renameFolder: (id: string, newName: string) => void;
  addNote: (note: Omit<NoteItem, 'id' | 'createdAt'>) => void;
  deleteNote: (id: string) => void;
  editNote: (id: string, updates: Partial<NoteItem>) => void;
  checkAndProcessAutoRenewals: () => void;
  settleAndRenewNote: (id: string) => void;
  undoRenewal: (id: string) => void;
}

export const useNoteStore = create<NoteState>()(
  persist(
    (set) => ({
      folders: [],
      notes: [],
      addFolder: (name) => {
        const id = Math.random().toString();
        set((state) => ({
          folders: [...state.folders, { id, name, createdAt: Date.now() }]
        }));
        return id;
      },
      deleteFolder: (id) => set((state) => ({
        folders: state.folders.filter(f => f.id !== id),
        notes: state.notes.filter(n => n.folderId !== id) // Cascade delete
      })),
      renameFolder: (id, newName) => set((state) => ({
        folders: state.folders.map(f => f.id === id ? { ...f, name: newName } : f)
      })),
      addNote: (note) => set((state) => ({
        notes: [...state.notes, { ...note, id: Math.random().toString(), createdAt: Date.now() }]
      })),
      deleteNote: (id) => set((state) => ({
        notes: state.notes.filter(n => n.id !== id)
      })),
      editNote: (id, updates) => set((state) => ({
        notes: state.notes.map(n => n.id === id ? { ...n, ...updates } : n)
      })),
      checkAndProcessAutoRenewals: () => {
        const now = Date.now();
        set((state) => {
          let hasChanges = false;
          const updatedNotes = state.notes.map((note) => {
            if (!note.autoRenew || note.isGiven) return note;

            let currentEnd = note.endDate;
            if (now <= currentEnd) return note;

            hasChanges = true;
            let newStartDate = currentEnd;
            let newAmount = note.amount;
            let newRenewalCount = (note.renewalCount || 0);
            let origStartDate = note.originalStartDate || note.startDate;
            let prevAmount = note.amount;
            let prevEndDate = currentEnd;

            // Loop in case multiple cycles passed while app was inactive
            while (now > currentEnd) {
              newRenewalCount += 1;
              newStartDate = currentEnd;
              prevEndDate = currentEnd;

              let extensionDays = 0;
              if (note.autoRenewType === 'custom_days' && note.autoRenewDays && note.autoRenewDays > 0) {
                extensionDays = note.autoRenewDays;
              } else if (note.durationType === 'years') {
                extensionDays = Math.round(note.duration * 365);
              } else if (note.durationType === 'months') {
                extensionDays = Math.round(note.duration * 30);
              } else {
                extensionDays = note.duration;
              }

              const d = new Date(newStartDate);
              d.setDate(d.getDate() + extensionDays);
              currentEnd = d.getTime();

              if (note.autoRenewType === 'compound') {
                const rate = note.autoRenewRate ?? 2;
                const interest = Math.round(newAmount * (rate / 100) * (extensionDays / 30));
                prevAmount = newAmount;
                newAmount += interest;
              }
            }

            let reminder = new Date(currentEnd);
            reminder.setDate(reminder.getDate() - 5);
            const reminderTime = reminder.getTime() < newStartDate ? newStartDate : reminder.getTime();

            return {
              ...note,
              startDate: newStartDate,
              endDate: currentEnd,
              amount: newAmount,
              reminderDate: reminderTime,
              renewalCount: newRenewalCount,
              originalStartDate: origStartDate,
              lastRenewedAt: now,
              previousAmount: prevAmount,
              previousEndDate: prevEndDate,
            };
          });

          return hasChanges ? { notes: updatedNotes } : state;
        });
      },
      settleAndRenewNote: (id: string) => set((state) => ({
        notes: state.notes.map((note) => {
          if (note.id !== id) return note;

          const now = Date.now();
          let extensionDays = 0;
          if (note.autoRenewType === 'custom_days' && note.autoRenewDays && note.autoRenewDays > 0) {
            extensionDays = note.autoRenewDays;
          } else if (note.durationType === 'years') {
            extensionDays = Math.round(note.duration * 365);
          } else if (note.durationType === 'months') {
            extensionDays = Math.round(note.duration * 30);
          } else {
            extensionDays = note.duration;
          }

          let newAmount = note.amount;
          if (note.autoRenewType === 'compound') {
            const rate = note.autoRenewRate ?? 2;
            const interest = Math.round(newAmount * (rate / 100) * (extensionDays / 30));
            newAmount += interest;
          }

          const end = new Date(now);
          end.setDate(end.getDate() + extensionDays);

          let reminder = new Date(end);
          reminder.setDate(reminder.getDate() - 5);

          return {
            ...note,
            startDate: now,
            endDate: end.getTime(),
            amount: newAmount,
            reminderDate: reminder.getTime() < now ? now : reminder.getTime(),
            renewalCount: (note.renewalCount || 0) + 1,
            originalStartDate: note.originalStartDate || note.startDate,
            lastRenewedAt: now,
            previousAmount: note.amount,
            previousEndDate: note.endDate,
            isGiven: false, // Remains active for new cycle
          };
        })
      })),
      undoRenewal: (id: string) => set((state) => ({
        notes: state.notes.map((note) => {
          if (note.id !== id) return note;
          return {
            ...note,
            amount: note.previousAmount || note.amount,
            endDate: note.previousEndDate || note.endDate,
            renewalCount: Math.max(0, (note.renewalCount || 1) - 1),
            isGiven: true, // Mark original note as paid/settled
            autoRenew: false, // Turn off auto-renew so it stays settled
          };
        })
      })),
    }),
    {
      name: 'note-storage',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);
