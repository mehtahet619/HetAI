import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./style.css";
import "./mobile.css";

if (window.HetAIAndroid) document.body.classList.add("mobile");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
