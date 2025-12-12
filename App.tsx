import React, { useState, useEffect } from 'react';
import Sidebar from './components/Sidebar';
import MainView from './components/MainView';
import Player from './components/Player';
import MobileNav from './components/MobileNav';
import EditPlaylistModal from './components/EditPlaylistModal';
import FolderPopup from './components/FolderPopup';
import QueuePopup from './components/QueuePopup';
import ClassificationView from './components/ClassificationView';
import PasswordModal from './components/PasswordModal';
import { Playlist, Track, ViewState } from './types';
import { analyzePlaylistVibe } from './services/geminiService';
import { saveTrackOffline, removeTrackOffline, getOfflineTrack, getAllOfflineTracks, OfflineTrack } from './services/offlineService';
import { extractMetadata } from './services/metadataService';

const App: React.FC = () => {
  const [view, setView] = useState<ViewState>({ type: 'home' });
  const [playlists, setPlaylists] = useState<Playlist[]>([
    {
      id: '1',
      name: 'Músicas Curtidas',
      description: 'As músicas que você mais ama.',
      coverUrl: 'https://misc.scdn.co/liked-songs/liked-songs-640.png',
      tracks: [],
      type: 'playlist',
      primaryColor: '#5038a0'
    }
  ]);
  
  const [currentTrack, setCurrentTrack] = useState<Track | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [volume, setVolume] = useState(0.5);
  
  // Audio Queue Logic
  const [activeQueue, setActiveQueue] = useState<Track[]>([]);
  const [originalQueue, setOriginalQueue] = useState<Track[]>([]); 
  const [queueIndex, setQueueIndex] = useState(-1);
  const [isShuffle, setIsShuffle] = useState(false);
  const [repeatMode, setRepeatMode] = useState<0 | 1 | 2>(0);

  // Modal States
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingPlaylistId, setEditingPlaylistId] = useState<string | null>(null);
  const [activeFolderPopupId, setActiveFolderPopupId] = useState<string | null>(null);
  const [isQueuePopupOpen, setIsQueuePopupOpen] = useState(false);
  
  // Library Security
  const [isLibraryUnlocked, setIsLibraryUnlocked] = useState(false);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);

  // Offline / Download Logic
  const [offlineTrackIds, setOfflineTrackIds] = useState<string[]>([]);
  const [downloadingIds, setDownloadingIds] = useState<string[]>([]);
  const [offlineTracksList, setOfflineTracksList] = useState<Track[]>([]);
  const [isOnline, setIsOnline] = useState(navigator.onLine);

  // App Logo State
  const [appLogo, setAppLogo] = useState<string>('/edgar.jpg');

  // Loading state for upload
  const [isUploading, setIsUploading] = useState(false);

  useEffect(() => {
    // Check initial offline status
    getAllOfflineTracks().then(tracks => {
      setOfflineTracksList(tracks);
      setOfflineTrackIds(tracks.map(t => t.id));
    });

    // Network listeners
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => {
        setIsOnline(false);
        // Force view to downloads if offline
        setView({ type: 'downloads' });
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const handleDownloadTrack = async (track: Track) => {
    if (offlineTrackIds.includes(track.id)) return;
    
    setDownloadingIds(prev => [...prev, track.id]);

    try {
      // Fetch audio blob
      const response = await fetch(track.src);
      const blob = await response.blob();
      
      // Save to IndexedDB
      await saveTrackOffline(track, blob);

      // Update State
      const savedTrack = await getOfflineTrack(track.id);
      if (savedTrack) {
          setOfflineTrackIds(prev => [...prev, track.id]);
          setOfflineTracksList(prev => [...prev, savedTrack]);
      }
    } catch (error) {
      console.error("Download failed", error);
      alert("Erro ao baixar música. Verifique sua conexão.");
    } finally {
      setDownloadingIds(prev => prev.filter(id => id !== track.id));
    }
  };

  const handleRemoveDownload = async (trackId: string) => {
    try {
      await removeTrackOffline(trackId);
      setOfflineTrackIds(prev => prev.filter(id => id !== trackId));
      setOfflineTracksList(prev => prev.filter(t => t.id !== trackId));
    } catch (error) {
      console.error("Remove failed", error);
    }
  };

  const handleLibraryAccess = () => {
    if (isLibraryUnlocked) {
      setView({ type: 'library' });
    } else {
      setIsPasswordModalOpen(true);
    }
  };

  const onPasswordSuccess = () => {
    setIsLibraryUnlocked(true);
    if (window.innerWidth < 768) {
      setView({ type: 'library' });
    }
  };

  const handleUploadFolder = async (files: FileList) => {
    if (!isLibraryUnlocked) {
      setIsPasswordModalOpen(true);
      return;
    }

    setIsUploading(true);

    const audioFiles: File[] = [];
    
    // Filter Audio Files
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (file.type.startsWith('audio/') || file.name.match(/\.(mp3|wav|ogg|m4a|flac)$/i)) {
        audioFiles.push(file);
      }
    }

    if (audioFiles.length === 0) {
      alert("Nenhum arquivo de áudio encontrado nesta pasta.");
      setIsUploading(false);
      return;
    }

    // Dictionary to group tracks by artist
    const tracksByArtist: Record<string, { tracks: Track[], cover?: string }> = {};
    const globalBatchId = Date.now();

    // Process files one by one (to extract metadata)
    for (let i = 0; i < audioFiles.length; i++) {
        const file = audioFiles[i];
        
        // 1. Get Metadata (ID3)
        const metadata = await extractMetadata(file);
        
        // 2. Determine Artist Name (Strict separation)
        let artistName = "Artista Desconhecido";
        let trackTitle = file.name.replace(/\.[^/.]+$/, "");

        if (metadata.artist && metadata.artist.trim() !== "") {
            artistName = metadata.artist.trim();
        } else {
            // Fallback: Try to parse filename "Artist - Title"
            const parts = trackTitle.split('-').map(s => s.trim());
            if (parts.length > 1) {
                artistName = parts[0];
                trackTitle = parts.slice(1).join(' - ');
            }
        }

        // 3. Use Metadata Title if available
        if (metadata.title && metadata.title.trim() !== "") {
            trackTitle = metadata.title.trim();
        }

        // 4. Create Track Object
        const newTrack: Track = {
            id: `local-${globalBatchId}-${i}`,
            title: trackTitle,
            artist: artistName,
            album: metadata.album || "Pasta Local",
            duration: 0,
            src: URL.createObjectURL(file),
            dateAdded: new Date().toISOString()
        };

        // 5. Add to Group
        if (!tracksByArtist[artistName]) {
            tracksByArtist[artistName] = { tracks: [] };
        }
        tracksByArtist[artistName].tracks.push(newTrack);
        
        // Store cover if found (first one wins for the playlist cover)
        if (metadata.coverBlobUrl && !tracksByArtist[artistName].cover) {
            tracksByArtist[artistName].cover = metadata.coverBlobUrl;
        }
    }

    // Generate Playlists from Groups
    const newPlaylists: Playlist[] = [];

    Object.entries(tracksByArtist).forEach(([artist, data], idx) => {
        const { tracks, cover } = data;
        
        // Create Playlist
        const newPlaylist: Playlist = {
            id: `pl-${globalBatchId}-${idx}`,
            name: artist,
            description: `Coleção de músicas de ${artist}`,
            coverUrl: cover || "",
            tracks: tracks,
            type: 'folder',
            primaryColor: "#535353" // Will be updated by AI later
        };

        newPlaylists.push(newPlaylist);

        // Optional: Run AI analysis for vibe description/color in background
        analyzePlaylistVibe(artist, tracks.map(t => t.title)).then(({ description, color }) => {
            setPlaylists(prev => prev.map(p => {
                if (p.id === newPlaylist.id) {
                    return { ...p, description: p.description.includes('Coleção') ? description : p.description, primaryColor: color };
                }
                return p;
            }));
        });
    });

    setPlaylists(prev => [...newPlaylists, ...prev]);
    setIsUploading(false);
    
    // Feedback
    alert(`${newPlaylists.length} playlists criadas com sucesso!`);
  };

  const handleLogoUpload = (file: File) => {
     const url = URL.createObjectURL(file);
     setAppLogo(url);
  };

  const handleDeletePlaylist = async (id: string) => {
    console.log("[Delete] Attempting to delete playlist:", id);
    const playlist = playlists.find(p => p.id === id);
    if (!playlist) return;

    if (!window.confirm(`Tem certeza que deseja excluir a pasta "${playlist.name}"? Esta ação não pode ser desfeita.`)) {
      console.log("[Delete] Cancelled by user.");
      return;
    }

    try {
      // 1. Memory Cleanup: Revoke Blob URLs
      if (playlist.tracks) {
        playlist.tracks.forEach(track => {
          if (track.src.startsWith('blob:')) {
            URL.revokeObjectURL(track.src);
          }
        });
      }

      // 2. Offline DB Cleanup
      if (playlist.type === 'folder' && playlist.tracks.length > 0) {
          const trackIdsToRemove = playlist.tracks.map(t => t.id).filter(tid => offlineTrackIds.includes(tid));
          
          if (trackIdsToRemove.length > 0) {
             console.log(`[Delete] Cleaning up ${trackIdsToRemove.length} offline tracks from DB...`);
             await Promise.allSettled(trackIdsToRemove.map(tid => handleRemoveDownload(tid)));
          }
      }

      // 3. Backend Cleanup (Best Effort)
      if (isOnline) {
        // Use the folder name or artist name as key for backend deletion
        fetch(`http://localhost:3001/delete-folder/${encodeURIComponent(playlist.name)}`, { method: 'DELETE' })
          .then(res => res.json())
          .then(data => console.log("[Backend]", data))
          .catch(err => console.warn("[Backend] Delete skipped or failed (likely offline/local)", err));
      }

    } catch (err) {
      console.error("Error during playlist cleanup:", err);
    } finally {
      // 4. Update UI State (Guaranteed execution)
      console.log(`[Delete] Removing playlist ${id} from state.`);
      setPlaylists(prev => prev.filter(p => p.id !== id));
      
      // Close any open modals related to this playlist
      if (view.type === 'playlist' && view.playlistId === id) {
          setView({ type: 'home' });
      }
      if (editingPlaylistId === id) {
          setIsEditModalOpen(false);
          setEditingPlaylistId(null);
      }
      if (activeFolderPopupId === id) {
          setActiveFolderPopupId(null);
      }
    }
  };

  const handleEditPlaylist = (id: string, name: string, description: string, coverFile: File | null) => {
    setPlaylists(prev => prev.map(pl => {
      if (pl.id === id) {
        return {
          ...pl,
          name,
          description,
          coverUrl: coverFile ? URL.createObjectURL(coverFile) : pl.coverUrl
        };
      }
      return pl;
    }));
    setIsEditModalOpen(false);
  };

  const openEditModal = (id: string) => {
    setEditingPlaylistId(id);
    setIsEditModalOpen(true);
  };

  const handlePlaylistClick = (id: string) => {
    const pl = playlists.find(p => p.id === id);
    if (pl?.type === 'folder') {
      setActiveFolderPopupId(id);
    } else {
      setView({ type: 'playlist', playlistId: id });
    }
  };

  const handlePlayTrack = async (track: Track, playlistId?: string) => {
    // --- OFFLINE PLAYBACK LOGIC ---
    let trackToPlay = { ...track };
    
    // Check if we have this track offline
    const offlineTrack = await getOfflineTrack(track.id);
    if (offlineTrack) {
        // Use the blob URL from IndexedDB
        trackToPlay.src = URL.createObjectURL(offlineTrack.audioBlob);
        console.log("Playing from Offline Cache");
    } else if (!isOnline && !track.src.startsWith('blob:')) {
        alert("Você está offline e esta música não foi baixada.");
        return;
    }

    setCurrentTrack(trackToPlay);
    setIsPlaying(true);
    
    if (playlistId) {
      const pl = playlists.find(p => p.id === playlistId);
      // For downloads view, use offlineTracksList
      const list = playlistId === 'downloads' ? offlineTracksList : (pl ? pl.tracks : []);

      if (list.length > 0) {
        setOriginalQueue(list); 
        if (isShuffle) {
            const otherTracks = list.filter(t => t.id !== track.id);
            const shuffled = [...otherTracks].sort(() => Math.random() - 0.5);
            const newQueue = [track, ...shuffled];
            setActiveQueue(newQueue);
            setQueueIndex(0);
        } else {
            setActiveQueue(list);
            const idx = list.findIndex(t => t.id === track.id);
            setQueueIndex(idx);
        }
      }
    } else if (activeQueue.length > 0) {
        const idx = activeQueue.findIndex(t => t.id === track.id);
        if (idx !== -1) setQueueIndex(idx);
    }
  };

  const toggleShuffle = () => {
    const newShuffleState = !isShuffle;
    setIsShuffle(newShuffleState);

    if (newShuffleState) {
        if (currentTrack && activeQueue.length > 0) {
            const otherTracks = activeQueue.filter(t => t.id !== currentTrack.id);
            const shuffled = [...otherTracks].sort(() => Math.random() - 0.5);
            const newQueue = [currentTrack, ...shuffled];
            setActiveQueue(newQueue);
            setQueueIndex(0);
        }
    } else {
        if (originalQueue.length > 0) {
            setActiveQueue(originalQueue);
            if (currentTrack) {
                const idx = originalQueue.findIndex(t => t.id === currentTrack.id);
                setQueueIndex(idx !== -1 ? idx : 0);
            }
        }
    }
  };

  const toggleRepeat = () => {
      setRepeatMode(prev => (prev + 1) % 3 as 0 | 1 | 2);
  };

  const toggleQueue = () => {
      if (view.type === 'queue') {
          setView({ type: 'home' }); 
      } else {
          setView({ type: 'queue' });
      }
  };

  const handleToggleFavorite = (track: Track) => {
    setPlaylists(prev => {
      return prev.map(pl => {
        if (pl.id === '1') { 
          const isAlreadyLiked = pl.tracks.some(t => t.id === track.id);
          if (isAlreadyLiked) {
            return { ...pl, tracks: pl.tracks.filter(t => t.id !== track.id) };
          } else {
             return { ...pl, tracks: [track, ...pl.tracks] };
          }
        }
        return pl;
      });
    });
  };

  const handleNext = () => {
    if (queueIndex < activeQueue.length - 1) {
        const nextIdx = queueIndex + 1;
        setQueueIndex(nextIdx);
        // We need to route through handlePlayTrack logic to ensure blob URLs are used if offline
        handlePlayTrack(activeQueue[nextIdx]);
    } else {
        if (repeatMode === 1 || repeatMode === 2) { 
            setQueueIndex(0);
            handlePlayTrack(activeQueue[0]);
        } else {
            setIsPlaying(false);
        }
    }
  };

  const handlePrev = () => {
      if (queueIndex > 0) {
          const prevIdx = queueIndex - 1;
          setQueueIndex(prevIdx);
          handlePlayTrack(activeQueue[prevIdx]);
      } else if (repeatMode === 1 || repeatMode === 2) {
          const lastIdx = activeQueue.length - 1;
          setQueueIndex(lastIdx);
          handlePlayTrack(activeQueue[lastIdx]);
      }
  };

  const currentTrackDownloadState: 'idle' | 'downloading' | 'downloaded' = currentTrack ? (
      downloadingIds.includes(currentTrack.id) ? 'downloading' :
      offlineTrackIds.includes(currentTrack.id) ? 'downloaded' :
      'idle'
  ) : 'idle';

  const handleToggleDownloadCurrent = () => {
      if (!currentTrack) return;
      if (currentTrackDownloadState === 'downloaded') {
          handleRemoveDownload(currentTrack.id);
      } else if (currentTrackDownloadState === 'idle') {
          handleDownloadTrack(currentTrack);
      }
  };

  const editingPlaylist = playlists.find(p => p.id === editingPlaylistId) || null;
  const popupPlaylist = playlists.find(p => p.id === activeFolderPopupId) || null;

  const likedSongsPlaylist = playlists.find(p => p.id === '1');
  const isCurrentTrackLiked = currentTrack && likedSongsPlaylist 
    ? likedSongsPlaylist.tracks.some(t => t.id === currentTrack.id) 
    : false;

  return (
    <div className="h-screen w-screen relative flex flex-col overflow-hidden text-white">
      {/* Dynamic Animated Background */}
      <div className="fixed inset-0 -z-10 bg-[#050505]">
          <div className="absolute top-[-10%] left-[-10%] w-[500px] h-[500px] bg-purple-900/30 rounded-full mix-blend-screen filter blur-[100px] opacity-70 animate-blob"></div>
          <div className="absolute top-[-10%] right-[-10%] w-[500px] h-[500px] bg-[#1ed760]/20 rounded-full mix-blend-screen filter blur-[100px] opacity-70 animate-blob animation-delay-2000"></div>
          <div className="absolute bottom-[-10%] left-[20%] w-[500px] h-[500px] bg-blue-900/30 rounded-full mix-blend-screen filter blur-[100px] opacity-70 animate-blob animation-delay-4000"></div>
          <div className="absolute inset-0 bg-[url('https://grainy-gradients.vercel.app/noise.svg')] opacity-10 brightness-100 contrast-150"></div>
      </div>

      {!isOnline && (
          <div className="bg-red-600 text-white text-xs text-center p-1 z-[200]">
              Modo Offline - Sem conexão com a internet
          </div>
      )}

      {/* Uploading Indicator */}
      {isUploading && (
        <div className="fixed top-0 left-0 w-full h-1 bg-neutral-800 z-[300]">
            <div className="h-full bg-[#1ed760] animate-pulse w-full"></div>
            <div className="fixed top-4 left-1/2 -translate-x-1/2 bg-[#282828] px-4 py-2 rounded-full shadow-xl flex items-center gap-2 text-sm font-bold z-[300]">
                <div className="w-4 h-4 border-2 border-[#1ed760] border-t-transparent rounded-full animate-spin"></div>
                Lendo músicas e organizando por artista...
            </div>
        </div>
      )}

      <div className="flex-1 flex overflow-hidden gap-0 md:gap-2 p-0 md:p-2 md:pb-0">
        <Sidebar 
          view={view} 
          setView={setView} 
          playlists={playlists} 
          onUploadFolder={handleUploadFolder}
          onPlaylistClick={handlePlaylistClick}
          isLibraryUnlocked={isLibraryUnlocked}
          onUnlockLibrary={() => setIsPasswordModalOpen(true)}
          onDeletePlaylist={handleDeletePlaylist}
          onLogoUpload={handleLogoUpload}
        />
        
        {view.type === 'classification' ? (
           <ClassificationView />
        ) : (
          <MainView 
            view={view} 
            playlists={playlists}
            currentTrack={currentTrack}
            isPlaying={isPlaying}
            onPlayTrack={handlePlayTrack}
            onTogglePlay={() => setIsPlaying(!isPlaying)}
            onEditPlaylist={openEditModal}
            setView={setView}
            onPlaylistClick={handlePlaylistClick}
            onUploadFolder={handleUploadFolder}
            activeQueue={activeQueue}
            isTrackLiked={(id) => likedSongsPlaylist?.tracks.some(t => t.id === id) || false}
            onToggleLikeTrack={handleToggleFavorite}
            downloadingIds={downloadingIds}
            offlineIds={offlineTrackIds}
            onDownloadTrack={handleDownloadTrack}
            onRemoveDownload={handleRemoveDownload}
            offlineTracksList={offlineTracksList}
            onDeletePlaylist={handleDeletePlaylist}
            appLogo={appLogo}
            onLogoUpload={handleLogoUpload}
          />
        )}

      </div>
      
      <Player 
        currentTrack={currentTrack}
        isPlaying={isPlaying}
        onPlayPause={() => setIsPlaying(!isPlaying)}
        onNext={handleNext}
        onPrev={handlePrev}
        volume={volume}
        onVolumeChange={setVolume}
        isLiked={isCurrentTrackLiked}
        onToggleLike={() => currentTrack && handleToggleFavorite(currentTrack)}
        isShuffle={isShuffle}
        repeatMode={repeatMode}
        onToggleShuffle={toggleShuffle}
        onToggleRepeat={toggleRepeat}
        isQueueVisible={view.type === 'queue'}
        onToggleQueue={toggleQueue}
        onOpenQueuePopup={() => setIsQueuePopupOpen(true)}
        downloadState={currentTrackDownloadState}
        onToggleDownload={handleToggleDownloadCurrent}
      />

      <MobileNav 
        view={view}
        setView={setView}
        onLibraryClick={handleLibraryAccess}
      />
      
      <EditPlaylistModal 
        playlist={editingPlaylist}
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        onSave={handleEditPlaylist}
        onDelete={handleDeletePlaylist}
      />

      <FolderPopup 
        playlist={popupPlaylist}
        isOpen={!!activeFolderPopupId}
        onClose={() => setActiveFolderPopupId(null)}
        currentTrack={currentTrack}
        isPlaying={isPlaying}
        onPlayTrack={handlePlayTrack}
        onTogglePlay={() => setIsPlaying(!isPlaying)}
        onDelete={handleDeletePlaylist}
      />

      <QueuePopup
        isOpen={isQueuePopupOpen}
        onClose={() => setIsQueuePopupOpen(false)}
        queue={activeQueue}
        currentTrack={currentTrack}
        onPlayTrack={(track) => handlePlayTrack(track)}
        isLiked={isCurrentTrackLiked}
        onToggleLike={() => currentTrack && handleToggleFavorite(currentTrack)}
      />

      <PasswordModal 
        isOpen={isPasswordModalOpen}
        onClose={() => setIsPasswordModalOpen(false)}
        onSuccess={onPasswordSuccess}
      />
    </div>
  );
};

export default App;