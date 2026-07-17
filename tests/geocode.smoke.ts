import { geocodeOne } from "../functions/lib/geocode.ts";
console.log("geocode:", await geocodeOne("낙산사","양양",true,"",null,{ left: 30 }));
