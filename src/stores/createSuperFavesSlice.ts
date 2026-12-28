import type { StateCreator } from "zustand";

// A super-fave is a second, more selective level of favorite. iNaturalist has
// no such level, so it lives only on this device. Every super-fave is also a
// regular fave: FaveButton faves an observation when it's super-faved and
// clears the super-fave when it's unfaved.
export interface SuperFave {
  // Server id, once the observation is uploaded. Explore filters by id.
  id?: number;
  superFavedAt: number;
}

export interface SuperFavesSlice {
  superFaves: Record<string, SuperFave>;
  setSuperFave: ( _uuid: string, _id?: number | null ) => void;
  clearSuperFave: ( _uuid: string ) => void;
}

const createSuperFavesSlice: StateCreator<SuperFavesSlice> = set => ( {
  superFaves: {},
  setSuperFave: ( uuid, id ) => set( state => {
    const existing = state.superFaves[uuid];
    const newId = id ?? existing?.id;
    if ( existing && existing.id === newId ) return state;
    return {
      superFaves: {
        ...state.superFaves,
        [uuid]: {
          ...( newId != null && { id: newId } ),
          superFavedAt: existing?.superFavedAt ?? Date.now( ),
        },
      },
    };
  } ),
  clearSuperFave: uuid => set( state => {
    if ( !state.superFaves[uuid] ) return state;
    const { [uuid]: _removed, ...rest } = state.superFaves;
    return { superFaves: rest };
  } ),
} );

// Server ids of super-faved observations, oldest super-fave first
export const superFavedIds = ( superFaves: Record<string, SuperFave> ): number[] => Object
  .values( superFaves )
  .filter( fave => typeof fave.id === "number" )
  .sort( ( a, b ) => a.superFavedAt - b.superFavedAt )
  .map( fave => fave.id as number );

export default createSuperFavesSlice;
