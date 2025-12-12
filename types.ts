export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number; // in seconds
  src: string;
  dateAdded: string;
  genre?: string; // Added for classifier
}

export interface Playlist {
  id: string;
  name: string;
  description: string;
  coverUrl: string;
  tracks: Track[];
  type: 'album' | 'playlist' | 'folder';
  primaryColor: string;
}

export type ViewState = 
  | { type: 'home' }
  | { type: 'playlist'; playlistId: string }
  | { type: 'search' }
  | { type: 'library' }
  | { type: 'classification' }
  | { type: 'queue' }
  | { type: 'downloads' };