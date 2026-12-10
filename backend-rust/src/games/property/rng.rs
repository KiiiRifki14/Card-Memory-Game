//! Deterministic match-local random stream. Only its commitment is public.
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Clone, Serialize, Deserialize)]
pub struct GameRng {
    seed: [u8; 32],
    counter: u64,
}

impl GameRng {
    pub fn new(seed: [u8; 32]) -> Self { Self { seed, counter: 0 } }

    pub fn commitment(&self) -> [u8; 32] {
        let mut hash = Sha256::new();
        hash.update(b"meja-properti/seed/v1");
        hash.update(self.seed);
        hash.finalize().into()
    }

    fn sample(&mut self, bound: u64) -> u64 {
        assert!(bound > 0);
        let threshold = bound.wrapping_neg() % bound;
        loop {
            let mut prf = Hmac::<Sha256>::new_from_slice(&self.seed).expect("fixed HMAC key");
            prf.update(b"meja-properti/random/v1");
            prf.update(&self.counter.to_be_bytes());
            self.counter = self.counter.checked_add(1).expect("RNG stream exhausted");
            let digest = prf.finalize().into_bytes();
            let draw = u64::from_be_bytes(digest[..8].try_into().unwrap());
            if draw >= threshold { return draw % bound; }
        }
    }

    pub fn dice(&mut self) -> [u8; 2] {
        [1 + self.sample(6) as u8, 1 + self.sample(6) as u8]
    }

    pub fn shuffle<T>(&mut self, values: &mut [T]) {
        for i in (1..values.len()).rev() {
            values.swap(i,self.sample(i as u64+1) as usize);
        }
    }

    pub fn turn_order(&mut self, count: usize) -> Vec<usize> {
        fn order(rng: &mut GameRng, seats: &mut [usize]) {
            if seats.len()<2 {return;}
            let mut rolls = Vec::with_capacity(seats.len());
            for &seat in seats.iter() {
                let [a,b]=rng.dice();
                rolls.push((a+b,seat));
            }
            rolls.sort_by_key(|&(roll,seat)|(std::cmp::Reverse(roll),seat));
            for (seat,(_,id)) in seats.iter_mut().zip(&rolls) {*seat=*id;}
            let mut begin=0;
            while begin<seats.len() {
                let end=begin+rolls[begin..].partition_point(|r|r.0==rolls[begin].0);
                order(rng,&mut seats[begin..end]);
                begin=end;
            }
        }
        let mut seats=(0..count).collect::<Vec<_>>();
        order(self,&mut seats);
        seats
    }
}
