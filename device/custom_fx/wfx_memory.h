// wfx_memory.h - working memory of the compiler
//
// Without exceptions std::vector cannot report that the memory ran out, the chip would restart. Therefore all vectors of the
// compiler use this allocator. It keeps a list of its blocks: if there is no memory left, the compiler is left with longjmp(),
// everything in the list is freed and wfxCompile() returns an error like for any other module that cannot be used.
#pragma once
#include "wfx_jit.h"
#include <setjmp.h>
#include <vector>

// Two tasks may compile at the same time, each has its own list. Test programs without operating system define this as nothing.
// The attribute is needed for the ESP32-C6: other models use a global offset table, which its linker script does not provide
#ifndef WFX_THREAD_LOCAL
#define WFX_THREAD_LOCAL __thread __attribute__((tls_model("local-exec")))
#endif

namespace wfx {

class Memory {
 public:
  static WFX_THREAD_LOCAL Memory* current;                   // of the compiler that runs in this task
  jmp_buf outOfMemory;                                       // where allocate() goes if it fails
  uint32_t used = 0, peak = 0;

  void* allocate(size_t bytes) {
    Block* b = (Block*)wfxTempAlloc(sizeof(Block) + bytes); if (!b) longjmp(outOfMemory, 1);
    b->bytes = sizeof(Block) + bytes; b->next = first; b->prev = nullptr; if (first) first->prev = b; first = b;
    used += b->bytes; if (used > peak) peak = used;
    return b + 1;
  }
  void release(void* p) {
    Block* b = (Block*)p - 1; used -= b->bytes;
    if (b->next) b->next->prev = b->prev;
    if (b->prev) b->prev->next = b->next; else first = b->next;
    wfxTempFree(b);
  }
  void releaseAll() { while (first) release(first + 1); }

 private:
  struct alignas(8) Block { Block *next, *prev; uint32_t bytes; };
  Block* first = nullptr;
};

template <class T> struct Allocator {
  using value_type = T;
  Allocator() = default;
  template <class U> Allocator(const Allocator<U>&) {}
  T* allocate(size_t n) { return static_cast<T*>(Memory::current->allocate(n * sizeof(T))); }
  void deallocate(T* p, size_t) { Memory::current->release(p); }
  template <class U> bool operator==(const Allocator<U>&) const { return true; }
  template <class U> bool operator!=(const Allocator<U>&) const { return false; }
};
template <class T> using Vec = std::vector<T, Allocator<T>>;

// The generated code grows in pieces, so it needs neither copies nor a large free block. A word is never divided
class CodeBuffer {
 public:
  static constexpr uint32_t PIECE = 1024;
  ~CodeBuffer() { for (uint8_t* p : pieces) Allocator<uint8_t>().deallocate(p, PIECE); }
  uint32_t size() const { return used; }
  void clear() { used = 0; }
  void push(uint8_t b) {
    if (used == pieces.size() * PIECE) { pieces.reserve(pieces.size() + 1); pieces.push_back(Allocator<uint8_t>().allocate(PIECE)); }
    pieces[used / PIECE][used % PIECE] = b; used++;
  }
  uint8_t& operator[](uint32_t i) { return pieces[i / PIECE][i % PIECE]; }
 private:
  Vec<uint8_t*> pieces;
  uint32_t used = 0;
};

}  // namespace wfx
