#!/usr/bin/env python3
"""
Evaluate Audio ID's local rarity filter (src/components/AudioId/audioIdLocalSpecies.ts).

A species is left out when it makes up fewer than N of every 100,000 verifiable
iNaturalist observations of its group (birds, mammals, frogs, insects) within
50 km, from one species_counts page of 500 per group, as the app fetches it.

  python3 scripts/bird_audio/eval_local.py [--cache DIR]

Reports, per cut, the labeled field detections the app reports now (logged
confidence >= 0.5) that it would drop, right and wrong, and how often it would
drop the true species of 300 research-grade sound observations from the
eval_regions.py regions (the observation itself not counted). Groups the
holdout didn't fetch count as rare, so its losses are an upper bound.
Responses are cached in --cache; a first run makes ~1,000 requests (~1 h).
Coordinates are rounded to 0.1 degrees before they're sent.
"""
import argparse
import json
import os
import sys
import time
import urllib.request

ROOT = os.path.dirname( os.path.dirname( os.path.dirname( os.path.abspath( __file__ ) ) ) )
sys.path.insert( 0, os.path.join( ROOT, "scripts" ) )
from firebase_auth import firebase_auth_query, firebase_base_url  # noqa: E402

API = "https://api.inaturalist.org/v1/observations"
GROUPS = ["Aves", "Mammalia", "Amphibia", "Insecta"]
RADIUS_KM, PER_PAGE, MIN_GROUP_TOTAL = 50, 500, 10000  # audioIdLocalSpecies.ts
THRESHOLD = 0.5
REGIONS = {  # eval_regions.py
    "birds, Seattle area": ( "Aves", 47, -123, 48.2, -121.6 ),
    "birds, eastern US": ( "Aves", 38, -80, 45, -70 ), "birds, Britain": ( "Aves", 50, -6, 56, 2 ),
    "frogs, eastern US": ( "Amphibia", 30, -90, 45, -70 ),
    "insects, eastern US": ( "Insecta", 30, -90, 45, -70 ),
    "birds, eastern Australia": ( "Aves", -38, 145, -26, 154 ),
    "birds, California": ( "Aves", 32.5, -122, 38.5, -116 ),
    "mammals, North America": ( "Mammalia", 25, -125, 55, -65 ),
    "frogs, western US": ( "Amphibia", 32, -125, 49, -110 ),
    "insects, Europe": ( "Insecta", 40, -5, 55, 20 )}


def get_json( url ):
    for attempt in range( 5 ):
        try:
            with urllib.request.urlopen( url, timeout=90 ) as r:
                out = json.load( r )
            time.sleep( 1 )  # iNaturalist asks for about one request a second
            return out
        except Exception as e:  # noqa: BLE001
            print( "retry", e, file=sys.stderr )
            time.sleep( 10 * ( attempt + 1 ) )
    raise SystemExit( f"failed: {url}" )


class Cache:
    def __init__( self, path ):
        self.path = path
        self.db = json.load( open( path ) ) if os.path.exists( path ) else {}

    def counts( self, group, lat, lng ):
        key = f"{group}|{lat}|{lng}"
        if key not in self.db:
            d = get_json( f"{API}/species_counts?verifiable=true&iconic_taxa={group}&lat={lat}"
                          f"&lng={lng}&radius={RADIUS_KM}&per_page={PER_PAGE}" )
            self.db[key] = {str( x["taxon"]["id"] ): x["count"] for x in d["results"]}
            json.dump( self.db, open( self.path, "w" ) )
        return self.db[key]


def is_rare( taxon_id, bird, counts, per100k ):
    """audioIdLocalSpecies.ts isLocallyRare; a group missing from counts is None."""
    cut = per100k / 100000
    groups = ["Aves"] if bird else GROUPS[1:]
    found = next( ( g for g in groups if counts.get( g ) and str( taxon_id ) in counts[g] ), None )
    if found:
        total = sum( counts[found].values( ) )
        return total >= MIN_GROUP_TOTAL and counts[found][str( taxon_id )] / total < cut

    def group_rare( g ):
        c = counts.get( g )
        if c is None:
            return True
        total = sum( c.values( ) )
        if total < MIN_GROUP_TOTAL:
            return False
        return len( c ) < PER_PAGE or min( c.values( ) ) / total < cut
    return all( group_rare( g ) for g in groups )


def main( ):
    ap = argparse.ArgumentParser( description=__doc__.split( "\n\n" )[0] )
    ap.add_argument( "--cache", default="/tmp/audio_id_local" )
    ap.add_argument( "--cuts", default="5,10,20,30" )
    args = ap.parse_args( )
    os.makedirs( args.cache, exist_ok=True )
    cache = Cache( os.path.join( args.cache, "species_counts.json" ) )

    with urllib.request.urlopen( f"{firebase_base_url( )}/audio_id_labels.json{firebase_auth_query( )}" ) as r:
        labels = json.load( r )
    species = json.load( open( os.path.join( ROOT, "src/components/AudioId/audioIdSpecies.json" ) ) )
    bird = {sp[2]: bool( sp[4] ) for sp in species}
    splits = json.load( open( os.path.join( ROOT, "src/components/AudioId/audioIdSplits.json" ) ) )
    split_taxa = {t[0] for s in splits.values( ) for t in s["taxa"]} | {s["shared"][0] for s in splits.values( )}

    field = []
    for lab in labels.values( ):
        if "latitude" not in lab or lab["confidence"] < THRESHOLD:
            continue
        lat, lng = round( lab["latitude"], 1 ), round( lab["longitude"], 1 )
        field.append( ( lab, {g: cache.counts( g, lat, lng ) for g in GROUPS} ) )

    hold_path = os.path.join( args.cache, "holdout.json" )
    if not os.path.exists( hold_path ):
        obs = []
        for name, ( group, s, w, n, e ) in REGIONS.items( ):
            d = get_json( f"{API}?sounds=true&quality_grade=research&iconic_taxa={group}&swlat={s}"
                          f"&swlng={w}&nelat={n}&nelng={e}&created_d1=2025-09-01&rank=species"
                          "&per_page=30&order_by=id" )
            for o in d["results"]:
                if o.get( "location" ):
                    lat, lng = map( float, o["location"].split( "," ) )
                    obs.append( dict( set=name, group=group, taxon=o["taxon"]["id"],
                                      lat=round( lat, 1 ), lng=round( lng, 1 ) ) )
        json.dump( obs, open( hold_path, "w" ) )
    holdout = json.load( open( hold_path ) )

    right = sum( lab.get( "labelTaxonId" ) == lab["predictedTaxonId"] for lab, _ in field )
    print( f"{len( field )} located field detections at >= {THRESHOLD}: {right} right, "
           f"{len( field ) - right} wrong; {len( holdout )} holdout sound observations\n" )
    for per100k in ( float( c ) for c in args.cuts.split( "," ) ):
        r = w = 0
        for lab, counts in field:
            tid = lab["predictedTaxonId"]
            if tid in split_taxa or not is_rare( tid, bird.get( tid, False ), counts, per100k ):
                continue
            if lab.get( "labelTaxonId" ) == tid:
                r += 1
            else:
                w += 1
        lost = []
        for o in holdout:
            counts = {o["group"]: dict( cache.counts( o["group"], o["lat"], o["lng"] ) )}
            c = counts[o["group"]]
            t = str( o["taxon"] )
            if t in c:
                c[t] -= 1
                if c[t] == 0:
                    del c[t]
            if is_rare( o["taxon"], o["group"] == "Aves", counts, per100k ):
                lost.append( o["set"] )
        print( f"{per100k:g} per 100,000: field drops {r} right / {w} wrong; "
               f"holdout loses {len( lost )}/{len( holdout )} {sorted( lost )}" )


if __name__ == "__main__":
    main( )
